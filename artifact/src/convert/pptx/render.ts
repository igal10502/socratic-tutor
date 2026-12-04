// Draw one slide onto a canvas, the way PowerPoint layers it: background, master
// graphics (unless the layout or slide hides them with showMasterSp="0"), layout
// graphics, then the slide's own shapes. Placeholders take position, fill, line,
// body and text styles from their layout and master placeholders. Returns the text
// lines drawn by the slide's own shapes (for the PDF text layer) and how much of
// the slide is pictures, charts, tables and drawings.
import type { TextRun } from '../pdfBuilder.ts'
import { drawChart } from './chart.ts'
import { colorMap, css, hexToRgba, readColor, themeScheme, type ColorContext, type Rgba } from './color.ts'
import { customGeometry, presetGeometry, adjustValues, type Geometry } from './geometry.ts'
import { layoutText, type BodyBox, type Paragraph, type Run } from './layout.ts'
import { spTree, type Deck, type Part, type Rel, type SlideRef } from './package.ts'
import { applyRunProps, autoNumber, familyFor, PT_TO_PX, resolvePara, type Fonts, type Layer, type RunStyle, type StyleContext } from './styles.ts'
import { attr, emu, find, kid, kids, num, path, relId } from './xml.ts'

export interface SlideResult {
  runs: TextRun[]
  visualShare: number
  textChars: number
}

interface Env {
  deck: Deck
  ctx: CanvasRenderingContext2D
  scale: number
  colors: ColorContext
  fonts: Fonts
  theme: Document | null
  slideNumber: number
  images: ImageCache
  layout: Part | null
  master: Part | null
  /** Collect text and visual area only for the slide's own shapes. */
  collect: boolean
  runs: TextRun[]
  visualArea: number
  textChars: number
  /**
   * Maps a shape's box from its group's child coordinates to slide px. Groups move
   * and resize their children's boxes; they never scale line widths or text (D-32).
   */
  map: (x: Xfrm) => Xfrm
}

export type ImageCache = Map<string, Promise<CanvasImageSource | null>>

// ---------- placeholders ----------

interface Ph {
  type: string
  idx: string | null
}

const NV = ['nvSpPr', 'nvPicPr', 'nvGraphicFramePr', 'nvGrpSpPr', 'nvCxnSpPr']

export function placeholderOf(el: Element): Ph | null {
  for (const nv of NV) {
    const ph = path(el, nv, 'nvPr', 'ph')
    if (ph) return { type: attr(ph, 'type') ?? 'body', idx: attr(ph, 'idx') }
  }
  return null
}

const MASTER_TYPE: Record<string, string> = { ctrTitle: 'title', subTitle: 'body', obj: 'body', body: 'body' }

/** The matching placeholder shape on a layout (by idx, then type) or master (by type). */
export function findPlaceholder(part: Part | null, ph: Ph, isMaster: boolean): Element | null {
  const tree = spTree(part)
  if (!tree) return null
  const shapes = [...tree.children].filter((c) => placeholderOf(c))
  if (!isMaster && ph.idx !== null) {
    const byIdx = shapes.find((s) => placeholderOf(s)!.idx === ph.idx)
    if (byIdx) return byIdx
  }
  const want = isMaster ? (MASTER_TYPE[ph.type] ?? ph.type) : ph.type
  return (
    shapes.find((s) => {
      const t = placeholderOf(s)!.type
      return (isMaster ? (MASTER_TYPE[t] ?? t) : t) === want
    }) ?? null
  )
}

// ---------- fills and lines ----------

type Fill =
  | { kind: 'none' }
  | { kind: 'solid'; color: Rgba }
  /** Linear at `angle`, or a path gradient (radial from `center`, fractions of the box). */
  | { kind: 'grad'; stops: Array<[number, Rgba]>; angle: number; center: [number, number] | null }
  | { kind: 'image'; blip: Element; part: Part }

function readFill(holder: Element | null, env: Env, part: Part, phClr?: Rgba): Fill | null {
  if (!holder) return null
  const colors = phClr ? { ...env.colors, phClr } : env.colors
  for (const c of holder.children) {
    switch (c.localName) {
      case 'noFill':
        return { kind: 'none' }
      case 'solidFill': {
        const color = readColor(c, colors)
        return color ? { kind: 'solid', color } : null
      }
      case 'gradFill': {
        const stops = kids(kid(c, 'gsLst'), 'gs')
          .map((gs): [number, Rgba] | null => {
            const col = readColor(gs, colors)
            return col ? [num(attr(gs, 'pos')) / 100000, col] : null
          })
          .filter((s): s is [number, Rgba] => !!s)
        const angle = num(attr(kid(c, 'lin'), 'ang'), 5400000) / 60000
        // <a:path path="shape|circle|rect"> with <a:fillToRect>: stop 0 at that rect, 100% at the edge.
        const pathEl = kid(c, 'path')
        let center: [number, number] | null = null
        if (pathEl) {
          const r = kid(pathEl, 'fillToRect')
          const l = num(attr(r, 'l')) / 100000
          const t = num(attr(r, 't')) / 100000
          const rr = num(attr(r, 'r')) / 100000
          const b = num(attr(r, 'b')) / 100000
          center = [(l + (1 - rr)) / 2, (t + (1 - b)) / 2]
        }
        return stops.length ? { kind: 'grad', stops: stops.sort((a, b) => a[0] - b[0]), angle, center } : null
      }
      case 'blipFill': {
        const blip = kid(c, 'blip')
        return blip ? { kind: 'image', blip, part } : null
      }
      case 'pattFill': {
        const fg = readColor(kid(c, 'fgClr'), colors)
        return fg ? { kind: 'solid', color: { ...fg, a: fg.a * 0.5 } } : null
      }
      case 'grpFill':
        return null
    }
  }
  return null
}

/** A theme style-matrix entry (fillStyleLst / bgFillStyleLst / lnStyleLst) by 1-based index. */
function themeStyle(env: Env, list: string, idx: number): Element | null {
  const lst = env.theme?.getElementsByTagNameNS('*', list)[0]
  return lst ? (lst.children[idx - 1] ?? null) : null
}

function styleRef(style: Element | null, name: string, env: Env): { idx: number; color: Rgba | null } | null {
  const ref = kid(style, name)
  if (!ref) return null
  return { idx: num(attr(ref, 'idx')), color: readColor(ref, env.colors) }
}

interface Stroke {
  color: Rgba
  width: number
  dash: number[] | null
  head: string | null
  tail: string | null
}

function readLine(ln: Element | null, style: Element | null, env: Env, part: Part): Stroke | null {
  const ref = styleRef(style, 'lnRef', env)
  let color: Rgba | null = null
  let width = 0.75 * PT_TO_PX
  let explicitNone = false
  if (ref && ref.idx > 0) {
    const themed = themeStyle(env, 'lnStyleLst', ref.idx)
    const f = readFill(themed, env, part, ref.color ?? undefined)
    if (f?.kind === 'solid') color = f.color
    else if (ref.color) color = ref.color
    if (themed && attr(themed, 'w')) width = emu(attr(themed, 'w'))
  }
  if (ln) {
    if (attr(ln, 'w')) width = Math.max(emu(attr(ln, 'w')), 0.5)
    const f = readFill(ln, env, part)
    if (f?.kind === 'none') explicitNone = true
    else if (f?.kind === 'solid') color = f.color
    else if (f?.kind === 'grad') color = f.stops[0][1]
  }
  if (explicitNone || !color) return null
  const dashName = attr(kid(ln, 'prstDash'), 'val')
  const dash = !dashName || dashName === 'solid' ? null : dashName.includes('dot') || dashName === 'sysDot' ? [width, width * 2] : [width * 4, width * 3]
  const end = (n: string) => {
    const t = attr(kid(ln, n), 'type')
    return t && t !== 'none' ? t : null
  }
  return { color, width, dash, head: end('headEnd'), tail: end('tailEnd') }
}

// ---------- images ----------

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp', svg: 'image/svg+xml' }

function loadImage(env: Env, part: Part, blip: Element): Promise<CanvasImageSource | null> {
  const rel = part.rels.get(relId(blip, 'embed') ?? '')
  if (!rel || rel.external) return Promise.resolve(null)
  let hit = env.images.get(rel.target)
  if (!hit) {
    hit = (async () => {
      const bytes = await env.deck.media(rel.target)
      const ext = (rel.target.split('.').pop() ?? '').toLowerCase()
      const type = MIME[ext]
      if (!bytes || !type) return null // EMF, WMF, TIFF: browsers can't draw them
      const blob = new Blob([bytes.slice().buffer], { type })
      try {
        if (type === 'image/svg+xml') {
          const url = URL.createObjectURL(blob)
          const img = new Image()
          img.src = url
          await img.decode()
          return img
        }
        return await createImageBitmap(blob)
      } catch {
        return null
      }
    })()
    env.images.set(rel.target, hit)
  }
  return hit
}

function imageSize(img: CanvasImageSource): [number, number] {
  const i = img as { width?: number; height?: number; naturalWidth?: number; naturalHeight?: number }
  return [i.naturalWidth || i.width || 1, i.naturalHeight || i.height || 1]
}

async function drawBlip(env: Env, part: Part, blipFill: Element, w: number, h: number): Promise<boolean> {
  const blip = kid(blipFill, 'blip')
  if (!blip) return false
  const img = await loadImage(env, part, blip)
  const { ctx } = env
  if (!img) {
    // A picture the browser can't decode (EMF/WMF/TIFF): show where it is.
    ctx.save()
    ctx.fillStyle = 'rgba(148,163,184,0.18)'
    ctx.fillRect(0, 0, w, h)
    ctx.strokeStyle = 'rgba(100,116,139,0.6)'
    ctx.setLineDash([4, 3])
    ctx.strokeRect(0.5, 0.5, w - 1, h - 1)
    ctx.restore()
    return true
  }
  const [iw, ih] = imageSize(img)
  const src = kid(blipFill, 'srcRect')
  const l = Math.max(0, num(attr(src, 'l')) / 100000)
  const t = Math.max(0, num(attr(src, 't')) / 100000)
  const r = Math.max(0, num(attr(src, 'r')) / 100000)
  const b = Math.max(0, num(attr(src, 'b')) / 100000)
  const sw = Math.max(1, iw * (1 - l - r))
  const sh = Math.max(1, ih * (1 - t - b))
  const alpha = kid(blip, 'alphaModFix')
  ctx.save()
  if (alpha) ctx.globalAlpha *= num(attr(alpha, 'amt'), 100000) / 100000
  ctx.drawImage(img, iw * l, ih * t, sw, sh, 0, 0, w, h)
  ctx.restore()
  return true
}

// ---------- geometry and painting ----------

function geometryOf(spPr: Element | null, w: number, h: number): Geometry {
  const cust = kid(spPr, 'custGeom')
  if (cust) return customGeometry(cust, w, h)
  const prst = kid(spPr, 'prstGeom')
  return presetGeometry(attr(prst, 'prst') ?? 'rect', w, h, adjustValues(prst))
}

function pathFor(g: Geometry): Path2D {
  const p = new Path2D()
  g.draw(p)
  return p
}

/** The outline to stroke: custom geometry may stroke different paths than it fills. */
function strokePathFor(g: Geometry, fillPath: Path2D): Path2D {
  if (!g.stroke) return fillPath
  const p = new Path2D()
  g.stroke(p)
  return p
}

async function paintFill(env: Env, fill: Fill | null, p: Path2D, w: number, h: number) {
  if (!fill || fill.kind === 'none') return
  const { ctx } = env
  if (fill.kind === 'solid') {
    ctx.fillStyle = css(fill.color)
    ctx.fill(p)
  } else if (fill.kind === 'grad' && fill.center) {
    // Path gradient: an ellipse from the center out to the box edges.
    const [fx, fy] = fill.center
    const rx = Math.max(fx, 1 - fx) * w || 1
    const ry = Math.max(fy, 1 - fy) * h || 1
    ctx.save()
    ctx.clip(p)
    ctx.translate(fx * w, fy * h)
    ctx.scale(rx, ry)
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1)
    for (const [pos, c] of fill.stops) g.addColorStop(Math.min(1, Math.max(0, pos)), css(c))
    ctx.fillStyle = g
    ctx.fillRect(-2, -2, 4, 4)
    ctx.restore()
  } else if (fill.kind === 'grad') {
    const a = (fill.angle * Math.PI) / 180
    const cx = w / 2
    const cy = h / 2
    const len = Math.abs(w * Math.cos(a)) / 2 + Math.abs(h * Math.sin(a)) / 2
    const g = ctx.createLinearGradient(cx - Math.cos(a) * len, cy - Math.sin(a) * len, cx + Math.cos(a) * len, cy + Math.sin(a) * len)
    for (const [pos, c] of fill.stops) g.addColorStop(Math.min(1, Math.max(0, pos)), css(c))
    ctx.fillStyle = g
    ctx.fill(p)
  } else {
    ctx.save()
    ctx.clip(p)
    await drawBlip(env, fill.part, fill.blip.parentElement!, w, h)
    ctx.restore()
  }
}

function arrowHead(ctx: CanvasRenderingContext2D, x: number, y: number, angle: number, size: number) {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(angle)
  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.lineTo(-size, -size / 2)
  ctx.lineTo(-size, size / 2)
  ctx.closePath()
  ctx.fill()
  ctx.restore()
}

function paintStroke(env: Env, stroke: Stroke | null, p: Path2D, g: Geometry, w: number, h: number, prst: string) {
  if (!stroke) return
  const { ctx } = env
  ctx.save()
  ctx.strokeStyle = css(stroke.color)
  ctx.fillStyle = css(stroke.color)
  ctx.lineWidth = stroke.width
  ctx.lineJoin = 'round'
  if (stroke.dash) ctx.setLineDash(stroke.dash)
  ctx.stroke(p)
  if (!g.fillable && (stroke.head || stroke.tail)) {
    const size = Math.max(6, stroke.width * 3.5)
    const bent = prst.startsWith('bentConnector')
    // End directions: straight from corner to corner, or the bent connector's last legs.
    if (stroke.tail) arrowHead(ctx, w, h, bent ? 0 : Math.atan2(h, w), size)
    if (stroke.head) arrowHead(ctx, 0, 0, bent ? Math.PI : Math.atan2(-h, -w), size)
  }
  ctx.restore()
}

// ---------- text ----------

let lastFont = ''
const fontString = (s: RunStyle) => `${s.italic ? 'italic ' : ''}${s.bold ? 'bold ' : ''}${Math.max(1, s.sizePx).toFixed(2)}px ${s.family}`

function measureWith(ctx: CanvasRenderingContext2D) {
  return (text: string, s: RunStyle) => {
    const f = fontString(s)
    if (f !== lastFont) {
      ctx.font = f
      lastFont = f
    }
    return ctx.measureText(text).width
  }
}

interface TextSource {
  txBody: Element
  /** Lowest priority first: defaultTextStyle, master txStyle, master/layout placeholder lstStyles. */
  layers: Layer[]
  /** Body properties, lowest priority first. */
  bodies: Element[]
  fontColor: Rgba | null
  part: Part
}

function paragraphs(src: TextSource, env: Env): Paragraph[] {
  const sctx: StyleContext = { colors: env.colors, fonts: env.fonts }
  const layers = [...src.layers, kid(src.txBody, 'lstStyle')]
  const counters: number[] = []
  const out: Paragraph[] = []
  for (const p of kids(src.txBody, 'p')) {
    const pPr = kid(p, 'pPr')
    const level = num(attr(pPr, 'lvl'))
    const { style, base } = resolvePara(layers, level, pPr, sctx, src.fontColor)
    const runs: Run[] = []
    const fam = { latin: env.fonts.minorLatin, cs: env.fonts.minorCs }
    for (const c of p.children) {
      if (c.localName === 'r' || c.localName === 'fld') {
        let text = kid(c, 't')?.textContent ?? ''
        if (c.localName === 'fld' && attr(c, 'type') === 'slidenum') text = String(env.slideNumber)
        runs.push({ text, style: applyRunProps(base, kid(c, 'rPr'), sctx, fam) })
      } else if (c.localName === 'br') runs.push({ text: '\n', style: applyRunProps(base, kid(c, 'rPr'), sctx, fam) })
    }
    const endStyle = applyRunProps(base, kid(p, 'endParaRPr'), sctx, { ...fam })
    const hasText = runs.some((r) => r.text.trim())
    // Autonumbers count per level; a shallower paragraph resets deeper levels.
    counters.length = level + 1
    let bulletText: string | null = null
    let bulletStyle: RunStyle | null = null
    if (style.bullet && hasText) {
      const first = runs.find((r) => r.text.trim())?.style ?? base
      bulletStyle = {
        ...first,
        bold: false,
        italic: false,
        underline: false,
        sizePx: first.sizePx * style.bullet.sizePct,
        color: style.bullet.color ?? first.color,
        family: style.bullet.kind === 'char' && style.bullet.family ? familyFor(style.bullet.family) : first.family,
      }
      if (style.bullet.kind === 'char') bulletText = mapSymbol(style.bullet.char, style.bullet.family)
      else {
        counters[level] = (counters[level] ?? style.bullet.startAt - 1) + 1
        bulletText = autoNumber(style.bullet.scheme, counters[level])
      }
    } else if (!style.bullet) counters[level] = undefined as unknown as number
    out.push({ style, runs, endSizePx: endStyle.sizePx, bulletText, bulletStyle })
  }
  return out
}

/** Wingdings/Symbol bullet characters → Unicode look-alikes. */
function mapSymbol(ch: string, font: string | null): string {
  const f = (font ?? '').toLowerCase()
  if (f.includes('wingdings')) return ({ 'ü': '✓', 'Ø': '➢', '§': '■', 'q': '❑', 'v': '❖', 'n': '■', 'l': '●', 'Ü': '✓', 'ð': '➢', 'à': '➔' } as Record<string, string>)[ch] ?? '•'
  if (f.includes('symbol')) return ch === '·' ? '•' : ch
  return ch
}

function bodyBox(bodies: Element[], w: number, h: number): BodyBox & { vert: string; rot: number } {
  const get = (name: string) => {
    let v: string | null = null
    for (const b of bodies) v = attr(b, name) ?? v
    return v
  }
  const has = (name: string) => {
    let el: Element | null = null
    for (const b of bodies) {
      const k = kid(b, 'normAutofit') ?? kid(b, 'spAutoFit') ?? kid(b, 'noAutofit')
      if (k) el = k
    }
    return el?.localName === name ? el : null
  }
  const norm = has('normAutofit')
  const fontScale = norm ? num(attr(norm, 'fontScale'), 100000) / 100000 : 1
  return {
    width: w,
    height: h,
    lIns: emu(get('lIns'), 91440 / 9525),
    tIns: emu(get('tIns'), 45720 / 9525),
    rIns: emu(get('rIns'), 91440 / 9525),
    bIns: emu(get('bIns'), 45720 / 9525),
    anchor: (get('anchor') === 'ctr' ? 'ctr' : get('anchor') === 'b' ? 'b' : 't') as BodyBox['anchor'],
    wrap: get('wrap') !== 'none',
    shrink: !!norm && !attr(norm, 'fontScale'),
    fontScale,
    lnSpcReduction: norm ? num(attr(norm, 'lnSpcReduction')) / 100000 : 0,
    vert: get('vert') ?? 'horz',
    rot: num(get('rot')) / 60000,
  }
}

function drawText(env: Env, src: TextSource, w: number, h: number) {
  const paras = paragraphs(src, env)
  if (!paras.some((p) => p.runs.some((r) => r.text.trim()))) return
  const box = bodyBox(src.bodies, w, h)
  const { ctx } = env
  ctx.save()
  let bw = w
  let bh = h
  if (box.vert === 'vert' || box.vert === 'eaVert' || box.vert === 'mongolianVert') {
    ctx.translate(w, 0)
    ctx.rotate(Math.PI / 2)
    ;[bw, bh] = [h, w]
  } else if (box.vert === 'vert270') {
    ctx.translate(0, h)
    ctx.rotate(-Math.PI / 2)
    ;[bw, bh] = [h, w]
  } else if (box.vert === 'wordArtVert' || box.vert === 'wordArtVertRtl') {
    // Stacked letters: one character per line, centred.
    for (const p of paras) {
      p.runs = p.runs.map((r) => ({ ...r, text: [...r.text.replace(/\s+/g, '')].join('\n') }))
      p.style = { ...p.style, align: 'ctr', marL: 0, indent: 0 }
    }
  }
  const measure = measureWith(ctx)
  const laid = layoutText(paras, { ...box, width: bw, height: bh }, measure)
  for (const line of laid.lines) {
    const baseY = laid.top + line.y + line.baseline
    const segs = line.bullet ? [line.bullet, ...line.segments] : line.segments
    for (const s of segs) {
      if (!s.text.trim()) continue
      ctx.font = fontString(s.style)
      lastFont = ctx.font
      ctx.fillStyle = css(s.style.color)
      ctx.direction = line.rtl ? 'rtl' : 'ltr'
      ctx.textAlign = line.rtl ? 'right' : 'left'
      const x = box.lIns + (line.rtl ? s.x + s.width : s.x)
      const y = baseY - s.style.baseline * s.style.sizePx
      ctx.fillText(s.text, x, y)
      if (s.style.underline || s.style.strike) {
        ctx.fillRect(box.lIns + s.x, s.style.underline ? y + s.style.sizePx * 0.12 : y - s.style.sizePx * 0.3, s.width, Math.max(1, s.style.sizePx / 16))
      }
    }
    if (env.collect && line.segments.length) {
      const text = line.segments.map((s) => s.text).join('').trim()
      if (text) {
        const x0 = box.lIns + Math.min(...line.segments.map((s) => s.x))
        const x1 = box.lIns + Math.max(...line.segments.map((s) => s.x + s.width))
        const y0 = laid.top + line.y
        env.runs.push({ text, ...deviceBox(ctx, env.scale, x0, y0, x1 - x0, line.height) })
        env.textChars += text.length
      }
    }
  }
  ctx.restore()
}

/** A box in current (shape) coordinates → axis-aligned box in slide px. */
function deviceBox(ctx: CanvasRenderingContext2D, scale: number, x: number, y: number, w: number, h: number) {
  const m = ctx.getTransform()
  const pts = [[x, y], [x + w, y], [x, y + h], [x + w, y + h]].map(([px, py]) => m.transformPoint(new DOMPoint(px, py)))
  const xs = pts.map((p) => p.x / scale)
  const ys = pts.map((p) => p.y / scale)
  const bx = Math.min(...xs)
  const by = Math.min(...ys)
  return { x: bx, y: by, w: Math.max(...xs) - bx, h: Math.max(...ys) - by }
}

function addVisual(env: Env, w: number, h: number) {
  if (!env.collect) return
  const b = deviceBox(env.ctx, env.scale, 0, 0, w, h)
  env.visualArea += b.w * b.h
}

// ---------- shapes ----------

export interface Xfrm {
  x: number
  y: number
  w: number
  h: number
  rot: number
  flipH: boolean
  flipV: boolean
}

function readXfrm(x: Element | null): Xfrm | null {
  if (!x) return null
  const off = kid(x, 'off')
  const ext = kid(x, 'ext')
  if (!off || !ext) return null
  return {
    x: emu(attr(off, 'x')),
    y: emu(attr(off, 'y')),
    w: emu(attr(ext, 'cx')),
    h: emu(attr(ext, 'cy')),
    rot: num(attr(x, 'rot')) / 60000,
    flipH: attr(x, 'flipH') === '1',
    flipV: attr(x, 'flipV') === '1',
  }
}

function enter(ctx: CanvasRenderingContext2D, x: Xfrm, flip: boolean) {
  ctx.translate(x.x + x.w / 2, x.y + x.h / 2)
  if (x.rot) ctx.rotate((x.rot * Math.PI) / 180)
  if (flip && (x.flipH || x.flipV)) ctx.scale(x.flipH ? -1 : 1, x.flipV ? -1 : 1)
  ctx.translate(-x.w / 2, -x.h / 2)
}

/** Layers of inherited placeholders for a shape in `part` (master first). */
function inherited(env: Env, part: Part, el: Element): Element[] {
  const ph = placeholderOf(el)
  if (!ph) return []
  const isSlide = part !== env.layout && part !== env.master
  const out: Element[] = []
  const m = part !== env.master ? findPlaceholder(env.master, ph, true) : null
  if (m) out.push(m)
  if (isSlide) {
    const l = findPlaceholder(env.layout, ph, false)
    if (l) out.push(l)
  }
  return out
}

function txStyleFor(env: Env, ph: Ph | null): Element | null {
  const styles = path(env.master?.doc.documentElement, 'txStyles')
  if (!ph) return kid(styles, 'otherStyle')
  if (ph.type === 'title' || ph.type === 'ctrTitle') return kid(styles, 'titleStyle')
  if (['body', 'subTitle', 'obj'].includes(ph.type)) return kid(styles, 'bodyStyle')
  return kid(styles, 'otherStyle')
}

async function drawSp(env: Env, part: Part, el: Element) {
  const chain = [...inherited(env, part, el), el]
  const spPrs = chain.map((c) => kid(c, 'spPr'))
  const raw = readXfrm(spPrs.map((s) => kid(s, 'xfrm')).reverse().find((x) => readXfrm(x)) ?? null)
  const xf = raw ? env.map(raw) : null
  if (!xf || (xf.w <= 0 && xf.h <= 0)) return
  const spPr = spPrs[spPrs.length - 1]
  const geomHolder = [...spPrs].reverse().find((s) => kid(s, 'prstGeom') || kid(s, 'custGeom')) ?? spPr
  const style = kid(el, 'style')
  const { ctx } = env
  ctx.save()
  enter(ctx, xf, true)
  const g = geometryOf(geomHolder, xf.w, xf.h)
  const p = pathFor(g)
  // Fill: the shape's own, else inherited, else its style's fillRef.
  let fill: Fill | null = null
  for (const s of [...spPrs].reverse()) {
    fill = readFill(s, env, part)
    if (fill) break
  }
  if (!fill) {
    const ref = styleRef(style, 'fillRef', env)
    if (ref && ref.idx > 0 && ref.idx < 1000) fill = readFill(themeStyle(env, 'fillStyleLst', ref.idx), env, part, ref.color ?? undefined) ?? (ref.color ? { kind: 'solid', color: ref.color } : null)
  }
  if (g.fillable) await paintFill(env, fill, p, xf.w, xf.h)
  const ln = [...spPrs].reverse().map((s) => kid(s, 'ln')).find((l) => l) ?? null
  paintStroke(env, readLine(ln, style, env, part), strokePathFor(g, p), g, xf.w, xf.h, attr(kid(geomHolder, 'prstGeom'), 'prst') ?? '')
  const visual = (fill && fill.kind !== 'none') || !g.fillable
  ctx.restore()

  // Text: rotated with the shape, never flipped.
  const txBody = kid(el, 'txBody')
  const hasText = !!txBody && txBody.textContent?.trim()
  if (visual && !hasText && xf.w * xf.h < 0.9 * env.deck.widthPx * env.deck.heightPx) {
    ctx.save()
    enter(ctx, xf, false)
    addVisual(env, xf.w, xf.h)
    ctx.restore()
  }
  if (!txBody || !hasText) return
  const ph = placeholderOf(el)
  const fontRef = kid(style, 'fontRef')
  const src: TextSource = {
    txBody,
    layers: [env.deck.defaultTextStyle, txStyleFor(env, ph), ...chain.slice(0, -1).map((c) => kid(kid(c, 'txBody'), 'lstStyle'))],
    bodies: chain.map((c) => kid(kid(c, 'txBody'), 'bodyPr')).filter((b): b is Element => !!b),
    fontColor: fontRef ? readColor(fontRef, env.colors) : null,
    part,
  }
  // SmartArt shapes may place their text in a separate box (dsp:txXfrm).
  const txRaw = readXfrm(kid(el, 'txXfrm'))
  const tx = txRaw ? env.map(txRaw) : xf
  ctx.save()
  enter(ctx, tx, false)
  drawText(env, src, tx.w, tx.h)
  ctx.restore()
}

async function drawPic(env: Env, part: Part, el: Element) {
  const chain = [...inherited(env, part, el), el]
  const rawPic = readXfrm(chain.map((c) => path(c, 'spPr', 'xfrm')).reverse().find((x) => readXfrm(x)) ?? null)
  const xf = rawPic ? env.map(rawPic) : null
  const blipFill = kid(el, 'blipFill')
  if (!xf || !blipFill) return
  const { ctx } = env
  ctx.save()
  enter(ctx, xf, true)
  const spPr = kid(el, 'spPr')
  const prst = attr(kid(spPr, 'prstGeom'), 'prst')
  if ((prst && prst !== 'rect') || kid(spPr, 'custGeom')) ctx.clip(pathFor(geometryOf(spPr, xf.w, xf.h)))
  await drawBlip(env, part, blipFill, xf.w, xf.h)
  ctx.restore()
  ctx.save()
  enter(ctx, xf, true)
  const g = geometryOf(spPr, xf.w, xf.h)
  paintStroke(env, readLine(kid(spPr, 'ln'), kid(el, 'style'), env, part), strokePathFor(g, pathFor(g)), g, xf.w, xf.h, prst ?? 'rect')
  addVisual(env, xf.w, xf.h)
  ctx.restore()
}

/**
 * A group maps its children's boxes (in child units, from chOff, scaled by
 * ext/chExt) into its own box. Only boxes move and resize: line widths and text
 * are never scaled (scaling the canvas instead caused huge strokes and text).
 */
export function groupMap(g: Xfrm, cx0: number, cy0: number, sx: number, sy: number): (c: Xfrm) => Xfrm {
  return (c) => ({ ...c, x: g.x + (c.x - cx0) * sx, y: g.y + (c.y - cy0) * sy, w: c.w * sx, h: c.h * sy })
}

async function drawGroup(env: Env, part: Part, el: Element) {
  const x = path(el, 'grpSpPr', 'xfrm')
  const raw = readXfrm(x)
  const { ctx } = env
  const outer = env.map
  ctx.save()
  if (raw) {
    const g = outer(raw)
    const cx0 = emu(attr(kid(x, 'chOff'), 'x'))
    const cy0 = emu(attr(kid(x, 'chOff'), 'y'))
    const cw = emu(attr(kid(x, 'chExt'), 'cx'))
    const ch = emu(attr(kid(x, 'chExt'), 'cy'))
    const sx = cw > 0 ? g.w / cw : 1
    const sy = ch > 0 ? g.h / ch : 1
    // Rotation and flips of the group turn its children as a whole.
    if (g.rot || g.flipH || g.flipV) {
      ctx.translate(g.x + g.w / 2, g.y + g.h / 2)
      if (g.rot) ctx.rotate((g.rot * Math.PI) / 180)
      if (g.flipH || g.flipV) ctx.scale(g.flipH ? -1 : 1, g.flipV ? -1 : 1)
      ctx.translate(-(g.x + g.w / 2), -(g.y + g.h / 2))
    }
    env.map = groupMap(g, cx0, cy0, sx, sy)
  }
  try {
    await drawChildren(env, part, el)
  } finally {
    env.map = outer
    ctx.restore()
  }
}

// Built-in "Medium Style 2 - Accent 1": PowerPoint's default table style, usually
// not written into tableStyles.xml.
const MEDIUM_2_ACCENT_1 = '{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}'

interface TableLook {
  whole: Rgba | null
  band: Rgba | null
  header: Rgba | null
  headerText: Rgba | null
  border: Rgba
}

function tableLook(env: Env, styleId: string | null): TableLook {
  const accent = hexToRgba(env.colors.scheme[env.colors.map.accent1 ?? 'accent1'] ?? '4472C4')
  const tint = (c: Rgba, k: number): Rgba => ({ r: c.r + (255 - c.r) * k, g: c.g + (255 - c.g) * k, b: c.b + (255 - c.b) * k, a: 1 })
  const def: TableLook = { whole: tint(accent, 0.8), band: tint(accent, 0.6), header: accent, headerText: { r: 255, g: 255, b: 255, a: 1 }, border: { r: 255, g: 255, b: 255, a: 1 } }
  if (!styleId || styleId === MEDIUM_2_ACCENT_1) return def
  const st = [...(env.deck.tableStyles?.getElementsByTagNameNS('*', 'tblStyle') ?? [])].find((s) => attr(s, 'styleId') === styleId)
  if (!st) return { whole: null, band: null, header: null, headerText: null, border: { r: 128, g: 128, b: 128, a: 1 } }
  const fillOf = (part: string) => readColor(find(path(kid(st, part), 'tcStyle', 'fill'), 'solidFill'), env.colors)
  return {
    whole: fillOf('wholeTbl'),
    band: fillOf('band1H'),
    header: fillOf('firstRow'),
    headerText: readColor(path(kid(st, 'firstRow'), 'tcTxStyle'), env.colors),
    border: readColor(find(path(kid(st, 'wholeTbl'), 'tcStyle', 'tcBdr'), 'solidFill'), env.colors) ?? { r: 128, g: 128, b: 128, a: 1 },
  }
}

async function drawTable(env: Env, part: Part, tbl: Element, xf: Xfrm) {
  const { ctx } = env
  const cols = kids(kid(tbl, 'tblGrid'), 'gridCol').map((c) => emu(attr(c, 'w')))
  const rows = kids(tbl, 'tr')
  const tblPr = kid(tbl, 'tblPr')
  const look = tableLook(env, kid(tblPr, 'tableStyleId')?.textContent?.trim() ?? null)
  const firstRow = attr(tblPr, 'firstRow') === '1'
  const bandRow = attr(tblPr, 'bandRow') === '1'
  const measure = measureWith(ctx)

  // Row heights grow to fit their text.
  const heights = rows.map((tr) => {
    let hgt = emu(attr(tr, 'h'))
    kids(tr, 'tc').forEach((tc, ci) => {
      const body = kid(tc, 'txBody')
      if (!body || attr(tc, 'hMerge') === '1' || attr(tc, 'vMerge') === '1') return
      const span = num(attr(tc, 'gridSpan'), 1)
      const w = cols.slice(ci, ci + span).reduce((a, b) => a + b, 0)
      const tcPr = kid(tc, 'tcPr')
      const src: TextSource = { txBody: body, layers: [env.deck.defaultTextStyle], bodies: [], fontColor: null, part }
      const paras = paragraphs(src, env)
      const laid = layoutText(paras, { width: w, height: 1e6, lIns: emu(attr(tcPr, 'marL'), 9.6), rIns: emu(attr(tcPr, 'marR'), 9.6), tIns: emu(attr(tcPr, 'marT'), 4.8), bIns: emu(attr(tcPr, 'marB'), 4.8), anchor: 't', wrap: true, shrink: false, fontScale: 1, lnSpcReduction: 0 }, measure)
      hgt = Math.max(hgt, laid.height + emu(attr(tcPr, 'marT'), 4.8) + emu(attr(tcPr, 'marB'), 4.8))
    })
    return hgt
  })

  ctx.save()
  ctx.translate(xf.x, xf.y)
  let y = 0
  for (const [ri, tr] of rows.entries()) {
    let x = 0
    for (const [ci, tc] of kids(tr, 'tc').entries()) {
      const span = num(attr(tc, 'gridSpan'), 1)
      const rowSpan = num(attr(tc, 'rowSpan'), 1)
      const w = cols.slice(ci, ci + span).reduce((a, b) => a + b, 0)
      const h = heights.slice(ri, ri + rowSpan).reduce((a, b) => a + b, 0)
      if (attr(tc, 'hMerge') === '1' || attr(tc, 'vMerge') === '1') {
        x += cols[ci] ?? 0
        continue
      }
      const tcPr = kid(tc, 'tcPr')
      const isHeader = firstRow && ri === 0
      const own = readFill(tcPr, env, part)
      const bg = own ? (own.kind === 'solid' ? own.color : null) : isHeader ? look.header : bandRow && (ri - (firstRow ? 1 : 0)) % 2 === 0 ? look.band : look.whole
      if (bg) {
        ctx.fillStyle = css(bg)
        ctx.fillRect(x, y, w, h)
      }
      ctx.strokeStyle = css(look.border)
      ctx.lineWidth = 1
      for (const [side, x0, y0, x1, y1] of [['lnL', x, y, x, y + h], ['lnR', x + w, y, x + w, y + h], ['lnT', x, y, x + w, y], ['lnB', x, y + h, x + w, y + h]] as const) {
        const ln = kid(tcPr, side)
        const s = ln ? readLine(ln, null, env, part) : null
        if (ln && !s) continue
        ctx.strokeStyle = css(s?.color ?? look.border)
        ctx.lineWidth = s?.width ?? 1
        ctx.beginPath()
        ctx.moveTo(x0, y0)
        ctx.lineTo(x1, y1)
        ctx.stroke()
      }
      const body = kid(tc, 'txBody')
      if (body) {
        const headerColor = isHeader ? look.headerText : null
        const src: TextSource = { txBody: body, layers: [env.deck.defaultTextStyle], bodies: [], fontColor: headerColor, part }
        ctx.save()
        ctx.translate(x, y)
        // Cell margins and anchoring through a synthetic body.
        const bodyPr = new DOMParser().parseFromString(
          `<a:bodyPr xmlns:a="a" lIns="${attr(tcPr, 'marL') ?? 91440}" rIns="${attr(tcPr, 'marR') ?? 91440}" tIns="${attr(tcPr, 'marT') ?? 45720}" bIns="${attr(tcPr, 'marB') ?? 45720}" anchor="${attr(tcPr, 'anchor') ?? 't'}"/>`,
          'application/xml',
        ).documentElement
        if (isHeader) {
          // Header rows are bold in the built-in styles.
          for (const r of body.getElementsByTagNameNS('*', 'rPr')) if (!r.hasAttribute('b')) r.setAttribute('b', '1')
        }
        drawText(env, { ...src, bodies: [bodyPr] }, w, h)
        ctx.restore()
      }
      x += w
    }
    y += heights[ri]
  }
  ctx.restore()
  ctx.save()
  ctx.translate(xf.x, xf.y)
  addVisual(env, cols.reduce((a, b) => a + b, 0), y)
  ctx.restore()
}

let diagramCounter = 0

async function drawFrame(env: Env, part: Part, el: Element) {
  const rawFrame = readXfrm(kid(el, 'xfrm')) ?? readXfrm(path(el, 'spPr', 'xfrm'))
  const xf = rawFrame ? env.map(rawFrame) : null
  const data = path(el, 'graphic', 'graphicData')
  if (!xf || !data) return
  const uri = attr(data, 'uri') ?? ''
  const { ctx } = env
  if (uri.endsWith('/table')) return drawTable(env, part, kid(data, 'tbl')!, xf)
  if (uri.endsWith('/chart')) {
    const rel = part.rels.get(relId(kid(data, 'chart')) ?? '')
    const chart = rel ? await env.deck.part(rel.target) : null
    if (chart) {
      ctx.save()
      drawChart(ctx, chart.doc, xf.x, xf.y, xf.w, xf.h, env.colors, familyFor(env.fonts.minorLatin))
      ctx.translate(xf.x, xf.y)
      addVisual(env, xf.w, xf.h)
      ctx.restore()
    }
    return
  }
  if (uri.endsWith('/diagram')) {
    // SmartArt: draw its pre-rendered drawing part (dsp shapes, frame-relative). The
    // diagram's data part names its drawing (dsp:dataModelExt relId, a rel of this
    // part); fall back to document order.
    let rel: Rel | null = null
    const dataRel = part.rels.get(relId(kid(data, 'relIds'), 'dm') ?? '')
    const dataPart = dataRel ? await env.deck.part(dataRel.target) : null
    const ext = dataPart ? find(dataPart.doc, 'dataModelExt') : null
    if (ext) rel = part.rels.get(attr(ext, 'relId') ?? '') ?? null
    if (!rel) {
      const drawings = [...part.rels.values()].filter((r) => r.type === 'diagramDrawing')
      rel = drawings[diagramCounter++ % Math.max(1, drawings.length)] ?? null
    }
    const drawing = rel ? await env.deck.part(rel.target) : null
    const tree = drawing ? find(drawing.doc, 'spTree') : null
    if (tree && drawing) {
      ctx.save()
      ctx.translate(xf.x, xf.y)
      await drawChildren(env, drawing, tree)
      addVisual(env, xf.w, xf.h)
      ctx.restore()
    }
  }
}

async function drawChildren(env: Env, part: Part, parent: Element, skipPlaceholders = false) {
  for (const child of parent.children) {
    const el: Element = child
    if (el.localName === 'AlternateContent') {
      const pick = kid(el, 'Fallback') ?? kid(el, 'Choice')
      if (!pick) continue
      await drawChildren(env, part, pick, skipPlaceholders)
      continue
    }
    if (attr(path(el, NV.find((n) => kid(el, n)) ?? 'nvSpPr', 'cNvPr'), 'hidden') === '1') continue
    if (skipPlaceholders && placeholderOf(el)) continue
    try {
      switch (el.localName) {
        case 'sp':
        case 'cxnSp':
          await drawSp(env, part, el)
          break
        case 'pic':
          await drawPic(env, part, el)
          break
        case 'grpSp':
          await drawGroup(env, part, el)
          break
        case 'graphicFrame':
          await drawFrame(env, part, el)
          break
      }
    } catch {
      // One broken shape never stops the slide.
    }
  }
}

async function drawBackground(env: Env, ref: SlideRef) {
  const { ctx, deck } = env
  for (const part of [ref.slide, ref.layout, ref.master]) {
    const bg = path(part?.doc.documentElement, 'cSld', 'bg')
    if (!bg || !part) continue
    const bgPr = kid(bg, 'bgPr')
    let fill = bgPr ? readFill(bgPr, env, part) : null
    const bgRef = kid(bg, 'bgRef')
    if (!fill && bgRef) {
      const idx = num(attr(bgRef, 'idx'))
      const color = readColor(bgRef, env.colors) ?? undefined
      fill = (idx > 1000 ? readFill(themeStyle(env, 'bgFillStyleLst', idx - 1000), env, part, color) : null) ?? (color ? { kind: 'solid', color } : null)
    }
    if (fill) {
      const r = new Path2D()
      r.rect(0, 0, deck.widthPx, deck.heightPx)
      ctx.fillStyle = '#fff'
      ctx.fill(r)
      await paintFill(env, fill, r, deck.widthPx, deck.heightPx)
      return
    }
  }
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, deck.widthPx, deck.heightPx)
}

export function themeFonts(theme: Document | null): Fonts {
  const fs = theme?.getElementsByTagNameNS('*', 'fontScheme')[0]
  const face = (group: string, script: string) => attr(path(kid(fs, group), script), 'typeface') || ''
  return {
    majorLatin: face('majorFont', 'latin') || 'Calibri Light',
    minorLatin: face('minorFont', 'latin') || 'Calibri',
    majorCs: face('majorFont', 'cs'),
    minorCs: face('minorFont', 'cs'),
  }
}

/** Draw slide `index` into `canvas` (sized to the slide × scale). */
export async function renderSlide(deck: Deck, index: number, canvas: HTMLCanvasElement, scale: number, images: ImageCache): Promise<SlideResult> {
  const ref = deck.slides[index]
  canvas.width = Math.round(deck.widthPx * scale)
  canvas.height = Math.round(deck.heightPx * scale)
  const ctx = canvas.getContext('2d')!
  ctx.setTransform(scale, 0, 0, scale, 0, 0)
  ctx.textBaseline = 'alphabetic'
  lastFont = ''
  diagramCounter = 0
  const theme = ref.theme?.doc ?? null
  const masterRoot = ref.master?.doc.documentElement ?? null
  const colors: ColorContext = {
    scheme: themeScheme(theme),
    map: colorMap(
      kid(masterRoot, 'clrMap'),
      path(ref.layout?.doc.documentElement, 'clrMapOvr', 'overrideClrMapping'),
      path(ref.slide.doc.documentElement, 'clrMapOvr', 'overrideClrMapping'),
    ),
  }
  const env: Env = {
    deck,
    ctx,
    scale,
    colors,
    fonts: themeFonts(theme),
    theme,
    slideNumber: index + 1,
    images,
    layout: ref.layout,
    master: ref.master,
    collect: false,
    runs: [],
    visualArea: 0,
    textChars: 0,
    map: (x) => x,
  }
  await drawBackground(env, ref)
  // showMasterSp="0" on the slide hides layout and master graphics; on the layout, the master's.
  const slideHides = attr(ref.slide.doc.documentElement, 'showMasterSp') === '0'
  const layoutHides = attr(ref.layout?.doc.documentElement, 'showMasterSp') === '0'
  const masterTree = spTree(ref.master)
  const layoutTree = spTree(ref.layout)
  if (!slideHides && !layoutHides && masterTree && ref.master) await drawChildren(env, ref.master, masterTree, true)
  if (!slideHides && layoutTree && ref.layout) await drawChildren(env, ref.layout, layoutTree, true)
  env.collect = true
  const tree = spTree(ref.slide)
  if (tree) await drawChildren(env, ref.slide, tree)
  return { runs: env.runs, visualShare: Math.min(1, env.visualArea / (deck.widthPx * deck.heightPx)), textChars: env.textChars }
}
