// Lay out paragraphs inside a text box: wrapping, bullets, indents, spacing,
// alignment, right-to-left paragraphs and autofit shrink. Pure: text is measured
// through an injected function, so it is unit-tested without a canvas.
import type { ParaStyle, RunStyle } from './styles.ts'

export interface Run {
  text: string
  style: RunStyle
}

export interface Paragraph {
  style: ParaStyle
  runs: Run[]
  /** Size used for an empty paragraph's height. */
  endSizePx: number
  /** Bullet text, already resolved (autonumbers are counted by the caller). */
  bulletText: string | null
  bulletStyle: RunStyle | null
}

export interface BodyBox {
  width: number
  height: number
  lIns: number
  tIns: number
  rIns: number
  bIns: number
  anchor: 't' | 'ctr' | 'b'
  wrap: boolean
  /** Shrink text on overflow (normAutofit without a stored fontScale). */
  shrink: boolean
  fontScale: number
  lnSpcReduction: number
}

export interface Segment {
  /** Left edge, relative to the content area (inside the insets). */
  x: number
  text: string
  style: RunStyle
  width: number
}

export interface Line {
  /** Top of the line box, relative to the first line. */
  y: number
  height: number
  /** Baseline offset from the line top. */
  baseline: number
  segments: Segment[]
  rtl: boolean
  bullet: Segment | null
}

export type Measure = (text: string, style: RunStyle) => number

const SPACE = /^\s+$/
const PIECES = /\n|[^\S\n]+|[　-鿿가-힯]|[^\s　-鿿가-힯]+/g

const scaled = (s: RunStyle, k: number): RunStyle => (k === 1 ? s : { ...s, sizePx: s.sizePx * k })

/** Lay out one paragraph. Line y values start at 0. */
export function layoutParagraph(para: Paragraph, width: number, measure: Measure, k = 1, lnRed = 0, wrap = true): { lines: Line[]; height: number } {
  const ps = para.style
  const runs = para.runs.map((r) => ({ text: r.text, style: scaled(r.style, k) }))
  const maxSize = Math.max(para.endSizePx * k, ...runs.map((r) => r.style.sizePx))
  const single = maxSize * 1.2
  const lineH = ps.lnPx !== null ? ps.lnPx : single * Math.max(0.1, ps.lnPct - lnRed)

  const bulletStyle = para.bulletStyle && para.bulletText ? scaled(para.bulletStyle, k) : null
  const bulletW = bulletStyle && para.bulletText ? measure(para.bulletText, bulletStyle) : 0
  const bulletX = ps.marL + ps.indent
  // Text after a bullet starts at marL, or just after the bullet if that is further.
  const firstX = bulletStyle ? Math.max(ps.marL, bulletX + bulletW + maxSize * 0.25) : ps.marL + ps.indent
  const restX = ps.marL

  const lines: Line[] = []
  let cur: Segment[] = []
  let x = firstX
  const newLine = () => {
    while (cur.length && SPACE.test(cur[cur.length - 1].text)) cur.pop()
    lines.push({ y: 0, height: lineH, baseline: 0, segments: cur, rtl: ps.rtl, bullet: null })
    cur = []
    x = restX
  }
  for (const r of runs) {
    for (const m of r.text.matchAll(PIECES)) {
      const text = m[0]
      if (text === '\n') {
        newLine()
        continue
      }
      if (SPACE.test(text)) {
        if (cur.length === 0 && lines.length > 0) continue // no leading spaces after a wrap
        const w = measure(text, r.style)
        cur.push({ x, text, style: r.style, width: w })
        x += w
        continue
      }
      let w = measure(text, r.style)
      if (wrap && x + w > width && cur.some((s) => !SPACE.test(s.text))) newLine()
      if (wrap && x + w > width && text.length > 1) {
        // One word wider than the box: break it by characters.
        let chunk = ''
        for (const ch of text) {
          if (chunk && x + measure(chunk + ch, r.style) > width) {
            const cw = measure(chunk, r.style)
            cur.push({ x, text: chunk, style: r.style, width: cw })
            newLine()
            chunk = ch
          } else chunk += ch
        }
        w = measure(chunk, r.style)
        cur.push({ x, text: chunk, style: r.style, width: w })
        x += w
        continue
      }
      cur.push({ x, text, style: r.style, width: w })
      x += w
    }
  }
  newLine()

  const align = ps.rtl ? (ps.align === 'l' ? 'r' : ps.align === 'r' ? 'l' : ps.align) : ps.align
  lines.forEach((ln, i) => {
    ln.y = i * lineH
    if (i === 0 && bulletStyle && para.bulletText) ln.bullet = { x: bulletX, text: para.bulletText, style: bulletStyle, width: bulletW }
    const end = ln.segments.length ? ln.segments[ln.segments.length - 1].x + ln.segments[ln.segments.length - 1].width : 0
    const free = Math.max(0, width - end)
    const shift = align === 'ctr' ? free / 2 : align === 'r' ? free : 0
    for (const s of ln.segments) s.x += shift
    if (ps.rtl) {
      for (const s of ln.segments) s.x = width - s.x - s.width
      if (ln.bullet) ln.bullet.x = width - ln.bullet.x - ln.bullet.width
    }
    const size = Math.max(para.endSizePx * k, ...ln.segments.map((s) => s.style.sizePx), ln.bullet?.style.sizePx ?? 0)
    // Baseline: centred line box, ~80% of the font size above the baseline.
    ln.baseline = (lineH - size * 1.2) / 2 + size * 0.95
  })
  return { lines, height: lines.length * lineH }
}

export interface Laid {
  lines: Line[]
  /** Offset of the first line from the box top (insets and anchoring applied). */
  top: number
  height: number
  scale: number
}

function stack(paras: Paragraph[], box: BodyBox, measure: Measure, k: number, red: number) {
  const width = Math.max(1, box.width - box.lIns - box.rIns)
  const lines: Line[] = []
  let y = 0
  paras.forEach((p, i) => {
    const single = Math.max(p.endSizePx * k, ...p.runs.map((r) => r.style.sizePx * k)) * 1.2
    if (i > 0) y += p.style.spcBefPx + p.style.spcBefPct * single
    const r = layoutParagraph(p, width, measure, k, red, box.wrap)
    for (const ln of r.lines) lines.push({ ...ln, y: ln.y + y })
    y += r.height + p.style.spcAftPx + p.style.spcAftPct * single
  })
  return { lines, height: y }
}

/** Lay out a text box, shrinking text when the box asks for it and it overflows. */
export function layoutText(paras: Paragraph[], box: BodyBox, measure: Measure): Laid {
  const avail = box.height - box.tIns - box.bIns
  let k = box.fontScale
  let red = box.lnSpcReduction
  let res = stack(paras, box, measure, k, red)
  if (box.shrink) {
    for (let i = 0; i < 14 && res.height > avail && k > 0.3; i++) {
      k *= 0.92
      red = Math.min(0.2, red + 0.02)
      res = stack(paras, box, measure, k, red)
    }
  }
  const top = box.anchor === 'ctr' ? box.tIns + (avail - res.height) / 2 : box.anchor === 'b' ? box.height - box.bIns - res.height : box.tIns
  return { lines: res.lines, top, height: res.height, scale: k }
}
