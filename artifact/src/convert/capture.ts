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

/** Text lines: words grouped by line, in DOM (reading) order. */
export function textLines(root: HTMLElement, origin: DOMRect): TextRun[] {
  const runs: TextRun[] = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const parent = node.parentElement
    if (!parent || !node.data.trim()) continue
    const style = getComputedStyle(parent)
    if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) continue
    let line: TextRun | null = null
    for (const m of node.data.matchAll(/\S+/g)) {
      range.setStart(node, m.index)
      range.setEnd(node, m.index + m[0].length)
      const r = range.getBoundingClientRect()
      if (r.width === 0 || r.height === 0) continue
      const box = { x: r.left - origin.left, y: r.top - origin.top, w: r.width, h: r.height }
      if (line && Math.abs(box.y - line.y) < Math.max(box.h, line.h) * 0.5) {
        const right = Math.max(line.x + line.w, box.x + box.w)
        const left = Math.min(line.x, box.x)
        line.text += ` ${m[0]}`
        line.x = left
        line.w = right - left
        line.h = Math.max(line.h, box.h)
      } else {
        if (line) runs.push(line)
        line = { text: m[0], ...box }
      }
    }
    if (line) runs.push(line)
  }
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

/**
 * Capture content taller than one page as several pages: the element is moved,
 * slice by slice, under a page-sized clipping frame, so no giant canvas is needed.
 */
export async function capturePages(el: HTMLElement, pageHeight: number, onPage?: () => void): Promise<Captured[]> {
  const origin = el.getBoundingClientRect()
  if (origin.height <= pageHeight * 1.02) {
    const one = await captureElement(el)
    onPage?.()
    return [one]
  }
  const cuts = cutPoints(origin.height, pageHeight, textLines(el, origin))
  const bounds = [0, ...cuts, origin.height]
  // frame = one full page (white below the cut, like paper); clip = this slice only,
  // so the start of the next slice never shows at the bottom.
  const frame = document.createElement('div')
  frame.style.cssText = `position:relative;overflow:hidden;background:#fff;width:${origin.width}px;height:${pageHeight}px`
  const clip = document.createElement('div')
  clip.style.cssText = 'position:relative;overflow:hidden'
  frame.append(clip)
  const parent = el.parentNode!
  const oldTransform = el.style.transform
  parent.insertBefore(frame, el)
  clip.append(el)
  const pages: Captured[] = []
  try {
    for (let i = 0; i + 1 < bounds.length; i++) {
      clip.style.height = `${bounds[i + 1] - bounds[i]}px`
      el.style.transform = `translateY(${-bounds[i]}px)`
      pages.push(await captureElement(frame))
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
 * Where to cut a tall page into pages of about `pageHeight`: just above any text
 * line the limit would slice (repeated until no line crosses the cut), but never
 * more than a quarter page early.
 */
export function cutPoints(totalHeight: number, pageHeight: number, runs: Array<Pick<TextRun, 'y' | 'h'>>): number[] {
  const cuts: number[] = []
  let start = 0
  while (totalHeight - start > pageHeight * 1.02) {
    const limit = start + pageHeight
    let cut = limit
    for (let moved = true, guard = 0; moved && guard < 50; guard++) {
      moved = false
      for (const r of runs) {
        if (r.y < cut && r.y + r.h > cut) {
          cut = r.y
          moved = true
        }
      }
    }
    if (cut <= start + pageHeight * 0.75) cut = limit
    cuts.push(cut)
    start = cut
  }
  return cuts
}
