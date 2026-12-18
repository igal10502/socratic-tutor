// Render Word and text files into the page (offscreen) so each slide or
// page can be captured. Browser only: needs real layout. Nothing here runs scripts
// from the file; the libraries build DOM from the XML.
import 'katex/dist/katex.min.css'
import { renderMarkdown } from '../render/markdown.ts'

/** A4 at 96 dpi, for documents without their own page size. */
export const A4_PX = { width: 794, height: 1123 }

/** An offscreen host: laid out and painted (capture needs that), but out of view. */
export function offscreenHost(): HTMLElement {
  const host = document.createElement('div')
  host.setAttribute('aria-hidden', 'true')
  host.style.cssText = 'position:fixed;left:-30000px;top:0;z-index:-1;pointer-events:none;background:#fff;color:#000'
  document.body.append(host)
  return host
}

/** Wait for fonts, images and two frames so layout is final. */
export async function settle(root: HTMLElement): Promise<void> {
  await document.fonts?.ready
  const imgs = [...root.querySelectorAll('img')].filter((i) => !i.complete)
  await Promise.all(
    imgs.map(
      (i) =>
        new Promise<void>((resolve) => {
          i.addEventListener('load', () => resolve(), { once: true })
          i.addEventListener('error', () => resolve(), { once: true })
        }),
    ),
  )
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
}

/**
 * Wait until nothing in `root` has changed for `quietMs` (charts draw over several
 * frames after the slide is inserted), up to `maxMs`.
 */
export function quiet(root: HTMLElement, quietMs = 300, maxMs = 3000): Promise<void> {
  return new Promise((resolve) => {
    let timer = setTimeout(done, quietMs)
    const cap = setTimeout(done, maxMs)
    const obs = new MutationObserver(() => {
      clearTimeout(timer)
      timer = setTimeout(done, quietMs)
    })
    obs.observe(root, { subtree: true, childList: true, attributes: true, characterData: true })
    function done() {
      obs.disconnect()
      clearTimeout(timer)
      clearTimeout(cap)
      resolve()
    }
  })
}

export function frames(n: number): Promise<void> {
  return new Promise((resolve) => {
    const step = (left: number) => (left <= 0 ? resolve() : requestAnimationFrame(() => step(left - 1)))
    step(n)
  })
}

export interface RenderedPage {
  el: HTMLElement
  /** The page's nominal height in CSS px; taller content is split into several pages. */
  pageHeight: number
  /** Blank space kept at the top and bottom of every page when taller content is split. */
  margins?: { top: number; bottom: number }
}

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'

const isOn = (el: Element | undefined) => {
  if (!el) return undefined
  const v = el.getAttributeNS(W_NS, 'val')
  return v === null || !['0', 'false', 'off'].includes(v)
}
const child = (el: Element | undefined, name: string) => (el ? [...el.children].find((c) => c.localName === name) : undefined)

export interface TableInfo {
  /** Right-to-left (w:bidiVisual): the first column is on the right. */
  rtl: boolean
  /** Leading rows marked to repeat at the top of each page (w:tblHeader). */
  headerRows: number
}

/** What docx-preview drops about each table in word/document.xml, in document order. */
export function tableInfo(documentXml: string): TableInfo[] {
  const doc = new DOMParser().parseFromString(documentXml, 'application/xml')
  return [...doc.getElementsByTagNameNS(W_NS, 'tbl')].map((tbl) => {
    let headerRows = 0
    for (const tr of [...tbl.children].filter((c) => c.localName === 'tr')) {
      if (!isOn(child(child(tr, 'trPr'), 'tblHeader'))) break
      headerRows++
    }
    return { rtl: isOn(child(child(tbl, 'tblPr'), 'bidiVisual')) ?? false, headerRows }
  })
}

/**
 * Put back what docx-preview ignores, when the rendered body tables line up
 * one-to-one with the XML's:
 * - w:bidiVisual: right-to-left tables came out with their columns mirrored. Flip
 *   them, keeping each paragraph's own direction (a paragraph that isn't RTL stays
 *   left-to-right inside an RTL table, as in Word).
 * - w:tblHeader: marked as `data-sd-header-rows`, for capturePages to repeat.
 */
export function applyTableInfo(host: HTMLElement, info: TableInfo[]): void {
  const tables = [...host.querySelectorAll<HTMLTableElement>('section.docx table')].filter((t) => !t.closest('header, footer'))
  if (tables.length !== info.length) return
  tables.forEach((t, i) => {
    if (info[i].headerRows > 0 && info[i].headerRows < t.rows.length) t.dataset.sdHeaderRows = String(info[i].headerRows)
  })
  const targets = tables.filter((_, i) => info[i].rtl)
  if (!targets.length) return
  const pinned = targets.flatMap((t) => [...t.querySelectorAll<HTMLElement>('p, li')]).map((p) => [p, getComputedStyle(p).direction] as const)
  for (const t of targets) {
    t.style.direction = 'rtl'
    // An RTL table without its own alignment starts at the right margin.
    if (!t.style.marginLeft && !t.style.marginRight) t.style.marginLeft = 'auto'
  }
  for (const [p, dir] of pinned) p.style.direction = dir
}

// List numbers: docx-preview draws them with CSS counters in ::before, which the
// page capture can't evaluate (only the "." showed). So the numbers are worked out
// here, the way the browser does, and written into the page as text.

const HEBREW: Array<[number, string]> = [
  [400, 'ת'], [300, 'ש'], [200, 'ר'], [100, 'ק'], [90, 'צ'], [80, 'פ'], [70, 'ע'], [60, 'ס'], [50, 'נ'],
  [40, 'מ'], [30, 'ל'], [20, 'כ'], [10, 'י'], [9, 'ט'], [8, 'ח'], [7, 'ז'], [6, 'ו'], [5, 'ה'], [4, 'ד'],
  [3, 'ג'], [2, 'ב'], [1, 'א'],
]
const ROMAN: Array<[number, string]> = [
  [1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i'],
]

function additive(n: number, table: Array<[number, string]>): string {
  let out = ''
  for (const [v, s] of table) {
    while (n >= v) {
      out += s
      n -= v
    }
  }
  return out
}

function alpha(n: number): string {
  let out = ''
  for (; n > 0; n = Math.floor((n - 1) / 26)) out = String.fromCharCode(97 + ((n - 1) % 26)) + out
  return out
}

/** A counter value in a CSS list-style-type (the ones Word numbering maps to; others as decimal). */
export function formatCounter(n: number, style = 'decimal'): string {
  if (style === 'none') return ''
  if (n < 1 && style !== 'decimal' && style !== 'decimal-leading-zero') return String(n)
  switch (style) {
    case 'decimal-leading-zero':
      return n >= 0 && n < 10 ? `0${n}` : String(n)
    case 'lower-alpha':
    case 'lower-latin':
      return alpha(n)
    case 'upper-alpha':
    case 'upper-latin':
      return alpha(n).toUpperCase()
    case 'lower-roman':
      return n < 4000 ? additive(n, ROMAN) : String(n)
    case 'upper-roman':
      return n < 4000 ? additive(n, ROMAN).toUpperCase() : String(n)
    case 'hebrew': {
      if (n > 999) return String(n)
      const rest = n % 100
      // 15 and 16 are written ט״ו / ט״ז, not with the letters of God's name.
      const tail = rest === 15 ? 'טו' : rest === 16 ? 'טז' : additive(rest, HEBREW)
      return additive(n - rest, HEBREW) + tail
    }
    case 'disc':
      return '•'
    case 'circle':
      return '◦'
    case 'square':
      return '▪'
    default:
      return String(n)
  }
}

function cssString(raw: string): string {
  return raw.replace(/\\([0-9a-fA-F]{1,6})\s?|\\([\s\S])/g, (_, hex: string | undefined, ch: string | undefined) =>
    hex ? String.fromCodePoint(parseInt(hex, 16)) : (ch ?? ''),
  )
}

/**
 * The text of a computed `content` value with counters filled in, or null when it
 * uses no counter (then the capture copes on its own).
 */
export function resolveContent(content: string, value: (name: string) => number): string | null {
  if (!/\bcounters?\(/.test(content)) return null
  let out = ''
  const re = /"((?:[^"\\]|\\[\s\S])*)"|'((?:[^'\\]|\\[\s\S])*)'|counters?\(\s*([\w-]+)\s*(?:,\s*(?:"[^"]*"|'[^']*')\s*)?(?:,\s*([\w-]+)\s*)?\)/g
  for (const m of content.matchAll(re)) {
    if (m[1] !== undefined || m[2] !== undefined) out += cssString(m[1] ?? m[2])
    else out += formatCounter(value(m[3]), m[4])
  }
  return out
}

function counterOps(value: string, dflt: number): Array<[string, number]> {
  if (!value || value === 'none') return []
  const parts = value.trim().split(/\s+/)
  const ops: Array<[string, number]> = []
  for (let i = 0; i < parts.length; i++) {
    const n = Number(parts[i + 1])
    if (parts[i + 1] !== undefined && Number.isInteger(n)) {
      ops.push([parts[i], n])
      i++
    } else ops.push([parts[i], dflt])
  }
  return ops
}

/** Replace counter-based ::before markers under `root` with text the capture can draw. */
export function materializeCounters(root: HTMLElement): void {
  const values = new Map<string, number>()
  const apply = (cs: CSSStyleDeclaration) => {
    for (const [k, v] of counterOps(cs.counterReset, 0)) values.set(k, v)
    for (const [k, v] of counterOps(cs.counterIncrement, 1)) values.set(k, (values.get(k) ?? 0) + v)
    for (const [k, v] of counterOps(cs.counterSet, 0)) values.set(k, v)
  }
  const found: Array<[HTMLElement, string, CSSStyleDeclaration]> = []
  // Counters here are flat (docx-preview numbers sibling paragraphs), so one map in
  // document order is enough; CSS's nested counter scopes aren't modelled.
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT)
  for (let el = walker.currentNode as HTMLElement | null; el; el = walker.nextNode() as HTMLElement | null) {
    apply(getComputedStyle(el))
    const before = getComputedStyle(el, '::before')
    if (before.content && before.content !== 'none' && before.content !== 'normal') {
      apply(before)
      const text = resolveContent(before.content, (name) => values.get(name) ?? 0)
      if (text !== null) found.push([el, text, before])
    }
  }
  for (const [el, text, before] of found) {
    const marker = document.createElement('span')
    marker.textContent = text
    for (const prop of ['font-family', 'font-size', 'font-weight', 'font-style', 'color', 'white-space', 'direction', 'unicode-bidi']) {
      marker.style.setProperty(prop, before.getPropertyValue(prop))
    }
    el.classList.add('sd-counted')
    el.prepend(marker)
  }
}

/** docx-preview's class for a style id. */
const styleClass = (id: string) => `docx_${id.replace(/[ .]+/g, '-').replace(/[&]+/g, 'and').toLowerCase()}`


/** Paragraph style ids from styles.xml, each with whether it has contextual spacing (basedOn followed). */
export function paragraphStyles(stylesXml: string): Map<string, boolean> {
  const doc = new DOMParser().parseFromString(stylesXml, 'application/xml')
  const own = new Map<string, { cs: boolean | undefined; basedOn: string | null }>()
  for (const s of doc.getElementsByTagNameNS(W_NS, 'style')) {
    if (s.getAttributeNS(W_NS, 'type') !== 'paragraph') continue
    const id = s.getAttributeNS(W_NS, 'styleId')
    if (!id) continue
    const pPr = [...s.children].find((c) => c.localName === 'pPr')
    const based = [...s.children].find((c) => c.localName === 'basedOn')
    own.set(id, {
      cs: isOn(pPr && [...pPr.children].find((c) => c.localName === 'contextualSpacing')),
      basedOn: based?.getAttributeNS(W_NS, 'val') ?? null,
    })
  }
  const out = new Map<string, boolean>()
  for (const id of own.keys()) {
    let cs: boolean | undefined
    for (let cur: string | null = id, guard = 0; cur && cs === undefined && guard < 20; guard++) {
      const s = own.get(cur)
      cs = s?.cs
      cur = s?.basedOn ?? null
    }
    out.set(id, cs ?? false)
  }
  return out
}

/**
 * Word's "don't add space between paragraphs of the same style" (w:contextualSpacing),
 * which docx-preview ignores: list items and code lines came out with a gap
 * between every one, so pages ran long.
 */
export function applyContextualSpacing(host: HTMLElement, styles: Map<string, boolean>): void {
  const byClass = new Map([...styles.keys()].map((id) => [styleClass(id), id]))
  const styleOf = (p: Element) => [...p.classList].map((c) => byClass.get(c)).find((id) => id !== undefined) ?? 'Normal'
  for (const p of host.querySelectorAll<HTMLElement>('section.docx p')) {
    const prev = p.previousElementSibling
    if (!(prev instanceof HTMLElement) || prev.tagName !== 'P') continue
    const id = styleOf(p)
    if (id !== styleOf(prev)) continue
    if (styles.get(id)) {
      p.style.marginTop = '0'
      prev.style.marginBottom = '0'
    }
  }
}

const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main'

/** Theme script codes (a:font script="…") for a language tag. */
function scriptOf(lang: string | null | undefined): string | null {
  if (!lang) return null
  const l = lang.toLowerCase()
  const base = l.split('-')[0]
  if (base === 'he' || base === 'yi') return 'Hebr'
  if (['ar', 'fa', 'ur', 'ps', 'ug'].includes(base)) return 'Arab'
  if (base === 'ja') return 'Jpan'
  if (base === 'ko') return 'Hang'
  if (base === 'zh') return l.includes('tw') || l.includes('hk') || l.includes('hant') ? 'Hant' : 'Hans'
  if (base === 'th') return 'Thai'
  return null
}

const cssFont = (name: string) => `'${name.replace(/[\\']/g, '\\$&')}'`

/**
 * CSS for every theme font docx-preview refers to. It only defines the two Latin
 * ones (majorHAnsi, minorHAnsi), so text set in a theme's complex-script or East
 * Asian font (Hebrew, Arabic, CJK) fell back to the page's own sans-serif, which
 * changes every line break. Word picks a script's font from the theme by the
 * document's language when the theme leaves it blank; so does this.
 */
export function themeFontCss(themeXml: string, stylesXml?: string): string {
  const theme = new DOMParser().parseFromString(themeXml, 'application/xml')
  let bidiLang: string | null = null
  let eaLang: string | null = null
  if (stylesXml) {
    const styles = new DOMParser().parseFromString(stylesXml, 'application/xml')
    const lang = styles.getElementsByTagNameNS(W_NS, 'docDefaults')[0]?.getElementsByTagNameNS(W_NS, 'lang')[0]
    bidiLang = lang?.getAttributeNS(W_NS, 'bidi') ?? null
    eaLang = lang?.getAttributeNS(W_NS, 'eastAsia') ?? null
  }
  const vars: string[] = []
  for (const [tag, kind] of [
    ['majorFont', 'major'],
    ['minorFont', 'minor'],
  ] as const) {
    const el = theme.getElementsByTagNameNS(A_NS, tag)[0]
    if (!el) continue
    const face = (name: string) => [...el.children].find((c) => c.localName === name)?.getAttribute('typeface') || ''
    const scriptFace = (script: string | null) =>
      (script && [...el.children].find((c) => c.localName === 'font' && c.getAttribute('script') === script)?.getAttribute('typeface')) || ''
    const latin = face('latin')
    const fonts: Record<string, string> = {
      Ascii: latin,
      HAnsi: latin,
      EastAsia: face('ea') || scriptFace(scriptOf(eaLang)) || latin,
      Bidi: face('cs') || scriptFace(scriptOf(bidiLang)) || latin,
    }
    for (const [k, v] of Object.entries(fonts)) if (v) vars.push(`--docx-${kind}${k}-font: ${cssFont(v)};`)
  }
  return vars.length ? ` section.docx { ${vars.join(' ')} }` : ''
}

/**
 * Shading on a text run is as tall as the font, which can be taller than the line:
 * the browser then paints it over the cell's border (Word clips it to the line).
 * Clipping cells vertically keeps the borders whole.
 */
const DOCX_FIXES =
  'section.docx td, section.docx th { overflow-x: visible; overflow-y: clip; } .sd-counted::before { content: none !important; }'

export async function renderDocx(host: HTMLElement, bytes: ArrayBuffer): Promise<RenderedPage[]> {
  const [{ renderAsync }, { default: JSZip }] = await Promise.all([import('docx-preview'), import('jszip')])
  await renderAsync(bytes, host, host, {
    inWrapper: false,
    breakPages: true,
    ignoreLastRenderedPageBreak: false,
    ignoreWidth: false,
    ignoreHeight: false,
    renderHeaders: true,
    renderFooters: true,
    renderFootnotes: true,
    renderEndnotes: true,
    useBase64URL: true,
    experimental: false,
  })
  const zip = await JSZip.loadAsync(bytes)
  const [documentXml, themeXml, stylesXml] = await Promise.all(
    ['word/document.xml', 'word/theme/theme1.xml', 'word/styles.xml'].map((name) => zip.file(name)?.async('string')),
  )
  const style = document.createElement('style')
  style.textContent = DOCX_FIXES + (themeXml ? themeFontCss(themeXml, stylesXml) : '')
  host.append(style)
  if (documentXml) applyTableInfo(host, tableInfo(documentXml))
  if (stylesXml) applyContextualSpacing(host, paragraphStyles(stylesXml))
  materializeCounters(host)
  await settle(host)
  await quiet(host)
  return [...host.querySelectorAll<HTMLElement>('section.docx')].map((el) => {
    const cs = getComputedStyle(el)
    const minH = parseFloat(cs.minHeight)
    const px = (v: string) => (Number.isFinite(parseFloat(v)) ? parseFloat(v) : 0)
    return {
      el,
      pageHeight: Number.isFinite(minH) && minH > 200 ? minH : A4_PX.height,
      margins: { top: px(cs.paddingTop), bottom: px(cs.paddingBottom) },
    }
  })
}

export async function renderText(host: HTMLElement, text: string, markdown: boolean): Promise<RenderedPage[]> {
  const page = document.createElement('div')
  page.dir = 'auto'
  page.style.cssText = `width:${A4_PX.width}px;box-sizing:border-box;padding:72px 80px;background:#fff;color:#111;font:15px/1.6 system-ui,sans-serif`
  if (markdown) {
    page.className = 'tutor-md'
    page.style.maxWidth = 'none'
    // Sanitized HTML (renderMarkdown runs DOMPurify).
    page.innerHTML = renderMarkdown(text)
  } else {
    page.style.whiteSpace = 'pre-wrap'
    page.textContent = text
  }
  // Tables and code blocks scroll in the tutor pane; on a page they must not show scrollbars.
  for (const el of page.querySelectorAll<HTMLElement>('table, pre, .math-block')) el.style.overflow = 'visible'
  for (const t of page.querySelectorAll<HTMLElement>('table')) t.style.display = 'table'
  host.append(page)
  await settle(host)
  return [{ el: page, pageHeight: A4_PX.height, margins: { top: 72, bottom: 72 } }]
}
