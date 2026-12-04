// Text style inheritance: presentation defaults → master text styles → (shape style
// font color) → placeholder lstStyles on master, layout and slide → paragraph pPr →
// run rPr. Produces plain ParaStyle / RunStyle objects for the layout engine.
import { readColor, type ColorContext, type Rgba } from './color.ts'
import { attr, emu, kid, num } from './xml.ts'

export const PT_TO_PX = 96 / 72

export interface RunStyle {
  sizePx: number
  bold: boolean
  italic: boolean
  underline: boolean
  strike: boolean
  color: Rgba
  /** CSS font-family list. */
  family: string
  /** Superscript (> 0) or subscript (< 0), as a fraction of the size. */
  baseline: number
}

export type Bullet =
  | { kind: 'char'; char: string; family: string | null; color: Rgba | null; sizePct: number }
  | { kind: 'auto'; scheme: string; startAt: number; color: Rgba | null; sizePct: number }

export interface ParaStyle {
  align: 'l' | 'ctr' | 'r' | 'just' | 'dist'
  rtl: boolean
  marL: number
  indent: number
  /** Line spacing: a percentage of single spacing, or exact points in px. */
  lnPct: number
  lnPx: number | null
  spcBefPct: number
  spcBefPx: number
  spcAftPct: number
  spcAftPx: number
  bullet: Bullet | null
  level: number
}

export interface Fonts {
  majorLatin: string
  minorLatin: string
  majorCs: string
  minorCs: string
}

export interface StyleContext {
  colors: ColorContext
  fonts: Fonts
}

/** A layer of level styles: lstStyle, a txStyles child, or defaultTextStyle. */
export type Layer = Element | null

const defaultRun = (ctx: StyleContext): RunStyle => ({
  sizePx: 18 * PT_TO_PX,
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  color: { r: 0, g: 0, b: 0, a: 1 },
  family: familyFor(ctx.fonts.minorLatin, ctx.fonts.minorCs),
  baseline: 0,
})

const defaultPara = (level: number): ParaStyle => ({
  align: 'l',
  rtl: false,
  marL: 0,
  indent: 0,
  lnPct: 1,
  lnPx: null,
  spcBefPct: 0,
  spcBefPx: 0,
  spcAftPct: 0,
  spcAftPx: 0,
  bullet: null,
  level,
})

export function familyFor(latin: string, cs?: string): string {
  const q = (f: string) => `"${f.replace(/"/g, '')}"`
  const list = [latin, cs].filter((f): f is string => !!f && f.trim() !== '').map(q)
  return [...new Set([...list, '"Segoe UI"', 'Arial', 'sans-serif'])].join(', ')
}

function themeFont(face: string | null, fonts: Fonts, cs: boolean): string | null {
  if (!face) return null
  switch (face) {
    case '+mj-lt':
    case '+mj-ea':
      return fonts.majorLatin
    case '+mn-lt':
    case '+mn-ea':
      return fonts.minorLatin
    case '+mj-cs':
      return fonts.majorCs || (cs ? fonts.majorLatin : null)
    case '+mn-cs':
      return fonts.minorCs || (cs ? fonts.minorLatin : null)
    default:
      return face
  }
}

/** Apply one rPr / defRPr element onto a run style. */
export function applyRunProps(s: RunStyle, rPr: Element | null, ctx: StyleContext, latinState: { latin: string; cs: string }): RunStyle {
  if (!rPr) return s
  const out = { ...s }
  const sz = attr(rPr, 'sz')
  if (sz) out.sizePx = (num(sz) / 100) * PT_TO_PX
  const b = attr(rPr, 'b')
  if (b !== null) out.bold = b === '1' || b === 'true'
  const i = attr(rPr, 'i')
  if (i !== null) out.italic = i === '1' || i === 'true'
  const u = attr(rPr, 'u')
  if (u !== null) out.underline = u !== 'none'
  const st = attr(rPr, 'strike')
  if (st !== null) out.strike = st !== 'noStrike'
  const bl = attr(rPr, 'baseline')
  if (bl !== null) out.baseline = num(bl) / 100000
  const fill = kid(rPr, 'solidFill')
  const c = fill ? readColor(fill, ctx.colors) : null
  if (c) out.color = c
  const latin = themeFont(attr(kid(rPr, 'latin'), 'typeface'), ctx.fonts, false)
  const cs = themeFont(attr(kid(rPr, 'cs'), 'typeface'), ctx.fonts, true)
  if (latin) latinState.latin = latin
  if (cs) latinState.cs = cs
  if (latin || cs) out.family = familyFor(latinState.latin, latinState.cs)
  return out
}

function spacing(el: Element | null): { pct: number | null; px: number | null } {
  if (!el) return { pct: null, px: null }
  const pct = kid(el, 'spcPct')
  const pts = kid(el, 'spcPts')
  if (pct) return { pct: num(attr(pct, 'val')) / 100000, px: null }
  if (pts) return { pct: null, px: (num(attr(pts, 'val')) / 100) * PT_TO_PX }
  return { pct: null, px: null }
}

/** Apply one pPr / lvlNpPr element onto a paragraph style. */
export function applyParaProps(p: ParaStyle, pPr: Element | null, ctx: StyleContext): ParaStyle {
  if (!pPr) return p
  const out = { ...p }
  const algn = attr(pPr, 'algn')
  if (algn) out.align = (['l', 'ctr', 'r', 'just', 'dist'].includes(algn) ? algn : 'l') as ParaStyle['align']
  const rtl = attr(pPr, 'rtl')
  if (rtl !== null) out.rtl = rtl === '1' || rtl === 'true'
  if (attr(pPr, 'marL') !== null) out.marL = emu(attr(pPr, 'marL'))
  if (attr(pPr, 'indent') !== null) out.indent = emu(attr(pPr, 'indent'))
  const ln = spacing(kid(pPr, 'lnSpc'))
  if (ln.pct !== null) {
    out.lnPct = ln.pct
    out.lnPx = null
  } else if (ln.px !== null) out.lnPx = ln.px
  const bef = spacing(kid(pPr, 'spcBef'))
  if (bef.pct !== null) {
    out.spcBefPct = bef.pct
    out.spcBefPx = 0
  } else if (bef.px !== null) {
    out.spcBefPx = bef.px
    out.spcBefPct = 0
  }
  const aft = spacing(kid(pPr, 'spcAft'))
  if (aft.pct !== null) {
    out.spcAftPct = aft.pct
    out.spcAftPx = 0
  } else if (aft.px !== null) {
    out.spcAftPx = aft.px
    out.spcAftPct = 0
  }

  // Bullets: the kind (none / char / autonum) and its font, color and size are
  // inherited separately.
  const prev = out.bullet
  const font = kid(pPr, 'buFont')
  const clr = kid(pPr, 'buClr')
  const szPct = kid(pPr, 'buSzPct')
  const color = clr ? readColor(clr, ctx.colors) : (prev?.color ?? null)
  const sizePct = szPct ? num(attr(szPct, 'val')) / 100000 : (prev?.sizePct ?? 1)
  if (kid(pPr, 'buNone')) out.bullet = null
  else if (kid(pPr, 'buChar')) {
    out.bullet = {
      kind: 'char',
      char: attr(kid(pPr, 'buChar'), 'char') ?? '•',
      family: font ? attr(font, 'typeface') : prev?.kind === 'char' ? prev.family : null,
      color,
      sizePct,
    }
  } else if (kid(pPr, 'buAutoNum')) {
    const an = kid(pPr, 'buAutoNum')
    out.bullet = { kind: 'auto', scheme: attr(an, 'type') ?? 'arabicPeriod', startAt: num(attr(an, 'startAt'), 1), color, sizePct }
  } else if (prev) {
    out.bullet = prev.kind === 'char' ? { ...prev, color, sizePct, family: font ? attr(font, 'typeface') : prev.family } : { ...prev, color, sizePct }
  }
  return out
}

const lvlName = (level: number) => `lvl${Math.min(Math.max(level, 0), 8) + 1}pPr`

export interface ResolvedPara {
  style: ParaStyle
  /** The run style the paragraph's text starts from (before each run's own rPr). */
  base: RunStyle
}

/**
 * Resolve a paragraph's style at `level` through the layers (lowest priority
 * first), then its own pPr. `fontColor` is the shape style's fontRef color.
 */
export function resolvePara(layers: Layer[], level: number, pPr: Element | null, ctx: StyleContext, fontColor: Rgba | null, fontColorAfter = 2): ResolvedPara {
  let style = defaultPara(level)
  let base = defaultRun(ctx)
  const fam = { latin: ctx.fonts.minorLatin, cs: ctx.fonts.minorCs }
  layers.forEach((layer, i) => {
    if (i === fontColorAfter && fontColor) base = { ...base, color: fontColor }
    const lvl = kid(layer, lvlName(level))
    style = applyParaProps(style, lvl, ctx)
    base = applyRunProps(base, kid(lvl, 'defRPr'), ctx, fam)
  })
  if (layers.length <= fontColorAfter && fontColor) base = { ...base, color: fontColor }
  style = applyParaProps(style, pPr, ctx)
  base = applyRunProps(base, kid(pPr, 'defRPr'), ctx, fam)
  return { style: { ...style, level }, base }
}

/** Autonumber text for item `n` (1-based). */
export function autoNumber(scheme: string, n: number): string {
  const roman = (k: number) => {
    const map: Array<[number, string]> = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']]
    let s = ''
    for (const [v, r] of map) {
      while (k >= v) {
        s += r
        k -= v
      }
    }
    return s
  }
  const alpha = (k: number) => {
    let s = ''
    while (k > 0) {
      k--
      s = String.fromCharCode(97 + (k % 26)) + s
      k = Math.floor(k / 26)
    }
    return s
  }
  let body: string
  if (scheme.startsWith('alphaLc')) body = alpha(n)
  else if (scheme.startsWith('alphaUc')) body = alpha(n).toUpperCase()
  else if (scheme.startsWith('romanLc')) body = roman(n)
  else if (scheme.startsWith('romanUc')) body = roman(n).toUpperCase()
  else if (scheme.startsWith('hebrew')) body = String(n)
  else body = String(n)
  if (scheme.endsWith('ParenBoth')) return `(${body})`
  if (scheme.endsWith('ParenR')) return `${body})`
  if (scheme.endsWith('Plain')) return body
  return `${body}.`
}
