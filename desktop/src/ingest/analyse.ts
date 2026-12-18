// Pure page analysis for ingest (F-02), ported from backend/app/ingest/pipeline.py
// (_page_title, analyse_page, build_outline, guess_kind_from_name). No pdf.js here:
// extract.ts turns pdf.js output into these inputs, so the heuristics are unit-tested
// with plain data.
import type { DocumentKind, OutlineItem } from '../lib/model.ts'

/** Below this many characters of extractable text a page counts as visual-heavy. */
export const VISUAL_TEXT_CHARS = 300
/** Share of the page covered by embedded images. */
export const VISUAL_IMAGE_AREA = 0.2
/**
 * Vector segments (lines, curves): diagrams, charts, table rules. PyMuPDF counts
 * drawing items (a rectangle is 1); pdf.js gives path segments (a rectangle is 3-4),
 * so the same limit is slightly more eager here, which is the safe direction.
 */
export const VISUAL_DRAWINGS = 25
export const MAX_TITLE_CHARS = 120
export const MAX_PAGES = 300 // backend studydesk_max_pages

/** One text line: its largest font size, its top y (0 = top of page) and its text. */
export interface TextLine {
  size: number
  y: number
  text: string
}

export interface PageFacts {
  number: number
  width: number
  height: number
  text: string
  lines: TextLine[]
  /** Total page area covered by images, in the same units as width * height. */
  imageArea: number
  imageCount: number
  drawingCount: number
}

export interface PageInfo {
  number: number
  width: number
  height: number
  text: string
  visualHeavy: boolean
  title: string | null
  imageCount: number
  drawingCount: number
}

/**
 * The slide/section heading: the first line in the top 40% of the page whose font
 * is clearly larger than the page's body text, plus lines directly below it in the
 * same size (wrapped headings). Port of _page_title.
 */
export function pageTitle(lines: TextLine[], pageHeight: number): string | null {
  const cutoff = pageHeight * 0.4
  const clean = lines.filter((l) => l.text.trim())
  const top = clean.filter((l) => l.y <= cutoff).sort((a, b) => a.y - b.y)
  if (top.length === 0) return null
  const topSize = Math.max(...top.map((l) => l.size))
  // Body size = the size covering the most characters among all *other* lines.
  const weight = new Map<number, number>()
  for (const l of clean) {
    if (l.size < topSize - 0.5) {
      const k = Math.round(l.size * 10) / 10
      weight.set(k, (weight.get(k) ?? 0) + l.text.trim().length)
    }
  }
  if (weight.size > 0) {
    let body = 0
    let best = -1
    for (const [size, w] of weight) {
      if (w > best) {
        best = w
        body = size
      }
    }
    if (topSize < body * 1.15) return null
  } else if (top.length > 3) {
    return null // many lines, all one size: body text or a table, not a heading
  }
  const heading: string[] = []
  let lastY: number | null = null
  for (const l of top) {
    if (l.size < topSize - 0.5) continue
    if (lastY !== null && l.y - lastY > topSize * 1.8) break // a separate block of big text
    heading.push(l.text.trim())
    lastY = l.y
  }
  const title = heading.join(' ').replace(/\s+/g, ' ').trim()
  if (!title || /^[\d\s/.\-–]+$/.test(title)) return null // just a page number
  return title.slice(0, MAX_TITLE_CHARS)
}

export function isVisualHeavy(f: Pick<PageFacts, 'text' | 'width' | 'height' | 'imageArea' | 'drawingCount'>): boolean {
  const area = Math.max(f.width * f.height, 1)
  return (
    f.text.trim().length < VISUAL_TEXT_CHARS ||
    f.imageArea / area >= VISUAL_IMAGE_AREA ||
    f.drawingCount >= VISUAL_DRAWINGS
  )
}

export function analysePage(f: PageFacts): PageInfo {
  return {
    number: f.number,
    width: f.width,
    height: f.height,
    text: f.text,
    visualHeavy: isVisualHeavy(f),
    title: pageTitle(f.lines, f.height),
    imageCount: f.imageCount,
    drawingCount: f.drawingCount,
  }
}

/** PDF bookmarks if present, otherwise per-page headings (typical for slides). */
export function buildOutline(
  toc: Array<{ level: number; title: string; page: number | null }>,
  pages: Array<Pick<PageInfo, 'number' | 'title'>>,
): OutlineItem[] {
  const fromToc = toc
    .filter((t) => t.title.trim() && t.page !== null && t.page >= 1)
    .map((t): OutlineItem => ({ level: t.level, title: t.title.trim(), page: t.page as number, source: 'toc' }))
  if (fromToc.length) return fromToc
  const result: OutlineItem[] = []
  let previous: string | null = null
  for (const p of pages) {
    if (p.title && p.title !== previous) result.push({ level: 1, title: p.title, page: p.number, source: 'heading' })
    previous = p.title ?? previous
  }
  return result
}

export function guessKindFromName(filename: string): DocumentKind | null {
  // Letter boundaries (not \b) so "lab3" and "hw2" match but "syllabus" doesn't.
  const name = filename.toLowerCase()
  if (/(?<![a-z])(labs?|assignment|homework|hw|exercise|ex|targil)(?![a-z])/.test(name)) return 'lab'
  if (/(?<![a-z])(exams?|midterm|final|quiz|moed)(?![a-z])/.test(name)) return 'exam'
  return null
}

export function guessKind(filename: string, pages: Array<Pick<PageInfo, 'width' | 'height'>>): DocumentKind {
  const guessed = guessKindFromName(filename)
  if (guessed) return guessed
  const landscape = pages.filter((p) => p.width > p.height).length
  return landscape >= pages.length / 2 ? 'slides' : 'textbook'
}
