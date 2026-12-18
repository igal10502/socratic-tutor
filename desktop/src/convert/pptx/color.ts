// DrawingML colors: srgbClr, schemeClr (through the theme and the master's color
// map), sysClr, prstClr, scrgbClr, hslClr, with modifiers (lumMod/lumOff, tint,
// shade, satMod, alpha). Output: CSS rgba().
import { attr, kid, num } from './xml.ts'

export interface Rgba {
  r: number
  g: number
  b: number
  a: number
}

export interface ColorContext {
  /** Theme scheme colors by name (dk1, lt1, accent1…), as hex. */
  scheme: Record<string, string>
  /** Master color map (+ overrides): bg1 → lt1, tx1 → dk1, … */
  map: Record<string, string>
  /** Color that a "phClr" placeholder color stands for (style matrix references). */
  phClr?: Rgba
}

const PRESET: Record<string, string> = {
  black: '000000', white: 'FFFFFF', red: 'FF0000', green: '008000', blue: '0000FF', yellow: 'FFFF00',
  gray: '808080', grey: '808080', darkGray: 'A9A9A9', lightGray: 'D3D3D3', orange: 'FFA500', purple: '800080',
  navy: '000080', teal: '008080', maroon: '800000', silver: 'C0C0C0', cyan: '00FFFF', magenta: 'FF00FF',
}

export const DEFAULT_MAP: Record<string, string> = {
  bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2',
  accent1: 'accent1', accent2: 'accent2', accent3: 'accent3', accent4: 'accent4', accent5: 'accent5', accent6: 'accent6',
  hlink: 'hlink', folHlink: 'folHlink',
}

/** Office 2013+ default theme, used when a deck has none. */
export const DEFAULT_SCHEME: Record<string, string> = {
  dk1: '000000', lt1: 'FFFFFF', dk2: '44546A', lt2: 'E7E6E6', accent1: '4472C4', accent2: 'ED7D31',
  accent3: 'A5A5A5', accent4: 'FFC000', accent5: '5B9BD5', accent6: '70AD47', hlink: '0563C1', folHlink: '954F72',
}

export function hexToRgba(hex: string, a = 1): Rgba {
  const h = hex.replace('#', '').padStart(6, '0')
  return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16), a }
}

export const css = (c: Rgba) => `rgba(${Math.round(c.r)},${Math.round(c.g)},${Math.round(c.b)},${+c.a.toFixed(3)})`

function toHsl({ r, g, b }: Rgba): [number, number, number] {
  const R = r / 255, G = g / 255, B = b / 255
  const max = Math.max(R, G, B), min = Math.min(R, G, B)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  const h = max === R ? (G - B) / d + (G < B ? 6 : 0) : max === G ? (B - R) / d + 2 : (R - G) / d + 4
  return [h / 6, s, l]
}

function fromHsl(h: number, s: number, l: number, a: number): Rgba {
  if (s === 0) return { r: l * 255, g: l * 255, b: l * 255, a }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  const f = (t: number) => {
    if (t < 0) t += 1
    if (t > 1) t -= 1
    if (t < 1 / 6) return p + (q - p) * 6 * t
    if (t < 1 / 2) return q
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6
    return p
  }
  return { r: f(h + 1 / 3) * 255, g: f(h) * 255, b: f(h - 1 / 3) * 255, a }
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n))

/** Apply DrawingML color modifiers (child elements of the color element). */
export function applyModifiers(c: Rgba, el: Element): Rgba {
  let out = { ...c }
  for (const m of el.children) {
    const v = num(attr(m, 'val')) / 100000
    switch (m.localName) {
      case 'alpha':
        out.a = clamp01(v)
        break
      case 'lumMod': {
        const [h, s, l] = toHsl(out)
        out = fromHsl(h, s, clamp01(l * v), out.a)
        break
      }
      case 'lumOff': {
        const [h, s, l] = toHsl(out)
        out = fromHsl(h, s, clamp01(l + v), out.a)
        break
      }
      case 'satMod': {
        const [h, s, l] = toHsl(out)
        out = fromHsl(h, clamp01(s * v), l, out.a)
        break
      }
      case 'tint': // toward white
        out = { r: out.r + (255 - out.r) * (1 - v), g: out.g + (255 - out.g) * (1 - v), b: out.b + (255 - out.b) * (1 - v), a: out.a }
        break
      case 'shade': // toward black
        out = { r: out.r * v, g: out.g * v, b: out.b * v, a: out.a }
        break
    }
  }
  return out
}

/** Resolve a color element (srgbClr, schemeClr, …) or a parent holding one (solidFill). */
export function readColor(el: Element | null | undefined, ctx: ColorContext): Rgba | null {
  if (!el) return null
  const c = ['srgbClr', 'schemeClr', 'sysClr', 'prstClr', 'scrgbClr', 'hslClr'].includes(el.localName)
    ? el
    : [...el.children].find((k) => ['srgbClr', 'schemeClr', 'sysClr', 'prstClr', 'scrgbClr', 'hslClr'].includes(k.localName))
  if (!c) return null
  let base: Rgba | null = null
  switch (c.localName) {
    case 'srgbClr':
      base = hexToRgba(attr(c, 'val') ?? '000000')
      break
    case 'sysClr':
      base = hexToRgba(attr(c, 'lastClr') ?? (attr(c, 'val') === 'window' ? 'FFFFFF' : '000000'))
      break
    case 'prstClr':
      base = hexToRgba(PRESET[attr(c, 'val') ?? ''] ?? '000000')
      break
    case 'scrgbClr':
      base = {
        r: (num(attr(c, 'r')) / 100000) * 255,
        g: (num(attr(c, 'g')) / 100000) * 255,
        b: (num(attr(c, 'b')) / 100000) * 255,
        a: 1,
      }
      break
    case 'hslClr':
      base = fromHsl(num(attr(c, 'hue')) / 21600000, num(attr(c, 'sat')) / 100000, num(attr(c, 'lum')) / 100000, 1)
      break
    case 'schemeClr': {
      const name = attr(c, 'val') ?? 'tx1'
      if (name === 'phClr') base = ctx.phClr ? { ...ctx.phClr } : hexToRgba('000000')
      else {
        const mapped = ctx.map[name] ?? name
        base = hexToRgba(ctx.scheme[mapped] ?? DEFAULT_SCHEME[mapped] ?? '000000')
      }
      break
    }
  }
  return base ? applyModifiers(base, c) : null
}

/** Theme scheme colors from a theme part's <a:clrScheme>. */
export function themeScheme(theme: Document | null | undefined): Record<string, string> {
  const out = { ...DEFAULT_SCHEME }
  const scheme = theme?.getElementsByTagNameNS('*', 'clrScheme')[0]
  if (!scheme) return out
  for (const c of scheme.children) {
    const v = kid(c, 'srgbClr') ?? kid(c, 'sysClr')
    const hex = v ? (attr(v, 'lastClr') ?? attr(v, 'val')) : null
    if (hex && /^[0-9a-f]{6}$/i.test(hex)) out[c.localName] = hex
  }
  return out
}

/** The master's <p:clrMap>, overridden by a layout's or slide's <a:overrideClrMapping>. */
export function colorMap(master: Element | null, ...overrides: Array<Element | null>): Record<string, string> {
  const out = { ...DEFAULT_MAP }
  const read = (el: Element | null) => {
    if (!el) return
    for (const a of el.attributes) out[a.localName] = a.value
  }
  read(master)
  for (const o of overrides) read(o)
  return out
}
