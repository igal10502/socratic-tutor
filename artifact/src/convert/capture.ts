// Capture a rendered slide or page: a JPEG of how it looks, the text lines with
// their boxes (for the invisible PDF text layer), and how much of it is pictures,
// diagrams or tables (for the visual-heavy flag). Browser only.
import type { TextRun } from './pdfBuilder.ts'

export interface Captured {
  jpeg: Uint8Array
  /** CSS px of the captured area. */
  width: number
  height: number
  /** Lines in CSS px, relative to the captured area. */
  runs: TextRun[]
  /** Share of the area covered by images, SVG, canvas, charts and tables (0-1). */
  visualShare: number
  textChars: number
}

const VISUAL_SELECTOR = 'img, svg, canvas, video, table'

const BLOCK = 'p, li, td, th, pre, h1, h2, h3, h4, h5, h6, div, section, article, header, footer, blockquote'

/**
 * Text lines: words grouped by line, in DOM (reading) order. A line carries on
 * across inline elements of one block, so a word split over several runs (Word
 * does this often: "C" + "ost") stays one word; words are joined with a space
 * only where the text has whitespace between them.
 */
export function textLines(root: HTMLElement, origin: DOMRect): TextRun[] {
  const runs: TextRun[] = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  let line: TextRun | null = null
  let lineBlock: Element | null = null
  let space = false
  const end = () => {
    if (line) runs.push(line)
    line = null
  }
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const parent = node.parentElement
    if (!parent) continue
    const block = parent.closest(BLOCK)
    if (block !== lineBlock) {
      end()
      lineBlock = block
      space = false
    }
    if (!node.data.trim()) {
      if (node.data) space = true
      continue
    }
    const style = getComputedStyle(parent)
    if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) continue
    for (const m of node.data.matchAll(/\S+/g)) {
      if (m.index > 0 && /\s/.test(node.data[m.index - 1])) space = true
      range.setStart(node, m.index)
      range.setEnd(node, m.index + m[0].length)
      const r = range.getBoundingClientRect()
      if (r.width === 0 || r.height === 0) continue
      const box = { x: r.left - origin.left, y: r.top - origin.top, w: r.width, h: r.height }
      const cur: TextRun | null = line
      if (cur && Math.abs(box.y - cur.y) < Math.max(box.h, cur.h) * 0.5) {
        const right = Math.max(cur.x + cur.w, box.x + box.w)
        const left = Math.min(cur.x, box.x)
        cur.text += space ? ` ${m[0]}` : m[0]
        cur.x = left
        cur.w = right - left
        cur.h = Math.max(cur.h, box.h)
      } else {
        end()
        line = { text: m[0], ...box }
      }
      space = false
    }
    if (/\s$/.test(node.data)) space = true
  }
  end()
  return runs.filter((r) => r.x + r.w > 0 && r.y + r.h > 0 && r.x < origin.width && r.y < origin.height)
}

export function visualShare(root: HTMLElement, origin: DOMRect): number {
  const area = Math.max(origin.width * origin.height, 1)
  let covered = 0
  const els = [...root.querySelectorAll<HTMLElement>(VISUAL_SELECTOR)]
  // Count outermost visual elements only (an <svg> inside a counted <table> isn't added twice).
  for (const el of els) {
    if (els.some((p) => p !== el && p.contains(el))) continue
    const r = el.getBoundingClientRect()
    const w = Math.max(0, Math.min(r.right, origin.right) - Math.max(r.left, origin.left))
    const h = Math.max(0, Math.min(r.bottom, origin.bottom) - Math.max(r.top, origin.top))
    covered += w * h
  }
  return Math.min(1, covered / area)
}

/** Render the element to a JPEG about `longEdge` px on its long side. */
export async function captureElement(el: HTMLElement, longEdge = 1800): Promise<Captured> {
  const { domToJpeg } = await import('modern-screenshot')
  const origin = el.getBoundingClientRect()
  const scale = Math.min(3, longEdge / Math.max(origin.width, origin.height, 1))
  const dataUrl = await domToJpeg(el, {
    scale,
    quality: 0.85,
    backgroundColor: '#ffffff',
    // Fonts are the system's: nothing to download (the page can't fetch other hosts).
    font: false,
    timeout: 15_000,
  })
  const runs = textLines(el, origin)
  return {
    jpeg: dataUrlBytes(dataUrl),
    width: origin.width,
    height: origin.height,
    runs,
    visualShare: visualShare(el, origin),
    textChars: runs.reduce((n, r) => n + r.text.length, 0),
  }
}

export interface PageMargins {
  top: number
  bottom: number
}

/**
 * Boxes a cut should not go through, besides text lines: table rows (a first row
 * together with the row under it, so a header row isn't left alone at the bottom
 * of a page) and pictures.
 */
export function keepTogether(root: HTMLElement, origin: DOMRect): Array<{ y: number; h: number }> {
  const box = (top: number, bottom: number) => ({ y: top - origin.top, h: bottom - top })
  const out: Array<{ y: number; h: number }> = []
  for (const t of root.querySelectorAll('table')) {
    const rows = [...t.rows]
    for (const r of rows) {
      const b = r.getBoundingClientRect()
      out.push(box(b.top, b.bottom))
    }
    const head = Number(t.dataset.sdHeaderRows) || 1
    if (rows.length > head) out.push(box(rows[0].getBoundingClientRect().top, rows[head].getBoundingClientRect().bottom))
  }
  for (const el of root.querySelectorAll('img, svg, canvas')) {
    const b = el.getBoundingClientRect()
    if (b.height > 0) out.push(box(b.top, b.bottom))
  }
  return out
}

/** A table's header rows, repeated at the top of each page the table runs onto (content px). */
export interface RepeatHeader {
  /** Top of the table, where its header rows start. */
  y: number
  /** Height of the header rows. */
  h: number
  /** Bottom of the table. */
  bottom: number
}

/** Tables marked with `data-sd-header-rows` (office.ts, from w:tblHeader). */
export function repeatHeaders(root: HTMLElement, origin: DOMRect): RepeatHeader[] {
  const out: RepeatHeader[] = []
  for (const t of root.querySelectorAll<HTMLTableElement>('table[data-sd-header-rows]')) {
    const n = Number(t.dataset.sdHeaderRows)
    const last = t.rows[n - 1]
    if (!last) continue
    const tb = t.getBoundingClientRect()
    out.push({ y: tb.top - origin.top, h: last.getBoundingClientRect().bottom - tb.top, bottom: tb.bottom - origin.top })
  }
  return out
}

/** The header to repeat on a page whose content starts at `start`: one whose table it starts inside, below the header. */
export function headerAt(headers: RepeatHeader[], start: number): RepeatHeader | undefined {
  return headers.find((t) => start >= t.y + t.h - 0.5 && start < t.bottom - 1)
}

/**
 * Capture content taller than one page as several pages: the element is moved,
 * slice by slice, under a page-sized clipping frame, so no giant canvas is needed.
 * With `margins`, every page after the first starts below a top margin and every
 * page but the last ends above a bottom margin (the element's own padding gives
 * the first page's top and the last page's bottom), like the printed document.
 * A page that starts inside a table with header rows repeats them first, as Word does.
 */
export async function capturePages(
  el: HTMLElement,
  pageHeight: number,
  opts: { margins?: PageMargins; onPage?: () => void } = {},
): Promise<Captured[]> {
  const { onPage } = opts
  const margins = opts.margins ?? { top: 0, bottom: 0 }
  const origin = el.getBoundingClientRect()
  if (origin.height <= pageHeight * 1.02) {
    const one = await captureElement(el)
    onPage?.()
    return [one]
  }
  const boxes = [...textLines(el, origin), ...keepTogether(el, origin)]
  // Trailing empty paragraphs and the bottom padding are not content: measure where
  // the content ends, so they never make a page of their own. A line or two may run
  // into half the bottom margin rather than start a nearly empty page.
  const contentEnd = boxes.length ? Math.max(...boxes.map((b) => b.y + b.h)) : origin.height
  const total = Math.min(origin.height, contentEnd + margins.bottom)
  const headers = repeatHeaders(el, origin)
  const cuts = total <= pageHeight + margins.bottom / 2 ? [] : cutPoints(total, pageHeight, boxes, margins, headers)
  const bounds = [0, ...cuts, cuts.length ? total : Math.min(total, pageHeight)]
  // frame = one full page (white around the slice, like paper); clip = this slice
  // only, so neither the end of the previous slice nor the start of the next shows.
  // head = a strip showing a copy's table header rows, when this page repeats them.
  const frame = document.createElement('div')
  frame.style.cssText = `position:relative;overflow:hidden;background:#fff;width:${origin.width}px;height:${pageHeight}px`
  const head = document.createElement('div')
  head.style.cssText = 'position:relative;overflow:hidden;display:none'
  const clip = document.createElement('div')
  clip.style.cssText = 'position:relative;overflow:hidden'
  frame.append(head, clip)
  let copy: HTMLElement | null = null
  const parent = el.parentNode!
  const oldTransform = el.style.transform
  parent.insertBefore(frame, el)
  clip.append(el)
  const pages: Captured[] = []
  try {
    for (let i = 0; i + 1 < bounds.length; i++) {
      const top = i === 0 ? 0 : margins.top
      const height = bounds[i + 1] - bounds[i]
      const header = i === 0 ? undefined : headerAt(headers, bounds[i])
      if (header) {
        copy ??= head.appendChild(el.cloneNode(true) as HTMLElement)
        copy.style.transform = `translateY(${-header.y}px)`
        head.style.display = 'block'
        head.style.marginTop = `${top}px`
        head.style.height = `${header.h}px`
        clip.style.marginTop = '0'
      } else {
        head.style.display = 'none'
        clip.style.marginTop = `${top}px`
      }
      clip.style.height = `${height}px`
      el.style.transform = `translateY(${-bounds[i]}px)`
      const page = await captureElement(frame)
      // Text layer: only the lines this page shows (layout boxes ignore the clips).
      const shown = (header?.h ?? 0) + height
      page.runs = page.runs.filter((r) => r.y + r.h / 2 >= top && r.y + r.h / 2 <= top + shown)
      page.textChars = page.runs.reduce((n, r) => n + r.text.length, 0)
      pages.push(page)
      onPage?.()
    }
  } finally {
    el.style.transform = oldTransform
    parent.insertBefore(el, frame)
    frame.remove()
  }
  return pages
}

export function dataUrlBytes(dataUrl: string): Uint8Array {
  const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1)
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/**
 * Where to cut a tall page into pages of about `pageHeight`: just above any box
 * (text line, table row, picture) the limit would slice, repeated until nothing
 * crosses the cut, but never more than a quarter page early. With margins, the
 * first page holds `pageHeight - bottom` of the content (it starts with the
 * element's own top padding), later pages `pageHeight - top - bottom`, and the
 * last page up to `pageHeight - top` (it ends with the element's bottom padding).
 * A page that starts inside a table with repeated header rows has that much less room.
 */
export function cutPoints(
  totalHeight: number,
  pageHeight: number,
  boxes: Array<Pick<TextRun, 'y' | 'h'>>,
  margins: PageMargins = { top: 0, bottom: 0 },
  headers: RepeatHeader[] = [],
): number[] {
  const cuts: number[] = []
  let start = 0
  for (;;) {
    const first = cuts.length === 0
    const repeat = first ? 0 : (headerAt(headers, start)?.h ?? 0)
    const fitsLast = (first ? pageHeight : pageHeight - margins.top) - repeat
    if (totalHeight - start <= fitsLast * 1.02) break
    const room = Math.max(pageHeight * 0.25, pageHeight - margins.bottom - (first ? 0 : margins.top) - repeat)
    const limit = start + room
    let cut = limit
    for (let moved = true, guard = 0; moved && guard < 50; guard++) {
      moved = false
      for (const r of boxes) {
        if (r.y < cut && r.y + r.h > cut) {
          cut = r.y
          moved = true
        }
      }
    }
    if (cut <= start + room * 0.75) cut = limit
    cuts.push(cut)
    start = cut
  }
  return cuts
}
