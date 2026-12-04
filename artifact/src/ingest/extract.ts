// pdf.js → plain page facts (F-02). Runs inside the ingest Web Worker (or on the main
// thread as a fallback). The heuristics live in analyse.ts.
import { OPS, Util, type PDFDocumentProxy } from 'pdfjs-dist'
import type { TextItem } from 'pdfjs-dist/types/src/display/api'
import type { DocumentKind, OutlineItem } from '../lib/model.ts'
import { analysePage, buildOutline, guessKind, MAX_PAGES, type PageFacts, type PageInfo, type TextLine } from './analyse.ts'

export type IngestMode = 'full' | 'text'

export interface IngestResult {
  pageCount: number
  pages: PageInfo[]
  outline: OutlineItem[]
  kind: DocumentKind
  visualPages: number[]
}

export class IngestError extends Error {
  readonly code: 'password' | 'no_pages' | 'too_many_pages' | 'invalid_pdf'
  constructor(code: IngestError['code'], message: string) {
    super(message)
    this.code = code
  }
}

const IMAGE_OPS = new Set<number>([
  OPS.paintImageXObject,
  OPS.paintInlineImageXObject,
  OPS.paintImageMaskXObject,
  OPS.paintSolidColorImageMask,
])
const IMAGE_GROUP_OPS = new Set<number>([OPS.paintInlineImageXObjectGroup, OPS.paintImageMaskXObjectGroup])

/** Count line and curve segments in pdf.js 6 path data (DrawOPS encoding). */
export function countSegments(data: ArrayLike<number> | null | undefined): number {
  if (!data) return 0
  let n = 0
  for (let i = 0; i < data.length; ) {
    switch (data[i]) {
      case 0: // moveTo
        i += 3
        break
      case 1: // lineTo
        n++
        i += 3
        break
      case 2: // curveTo
        n++
        i += 7
        break
      case 3: // quadraticCurveTo
        n++
        i += 5
        break
      case 4: // closePath
        i += 1
        break
      default:
        return n // unknown encoding: stop rather than misread
    }
  }
  return n
}

/** Group text items into lines (top-down), with each line's largest font size. */
function textLines(items: TextItem[], viewportTransform: number[]): { lines: TextLine[]; text: string } {
  const lines: TextLine[] = []
  let text = ''
  let cur: { size: number; base: number; y: number; text: string } | null = null
  const flush = () => {
    if (cur && cur.text.trim()) lines.push({ size: cur.size, y: cur.y, text: cur.text.replace(/\s+/g, ' ').trim() })
    cur = null
  }
  for (const it of items) {
    text += it.str + (it.hasEOL ? '\n' : '')
    if (!it.str) {
      if (it.hasEOL) flush()
      continue
    }
    const t = Util.transform(viewportTransform, it.transform)
    const size = Math.hypot(t[2], t[3])
    const base = t[5]
    if (cur && Math.abs(base - cur.base) > Math.max(size, cur.size) * 0.5) flush()
    if (!cur) cur = { size, base, y: base - size, text: '' }
    cur.text += it.str
    cur.size = Math.max(cur.size, size)
    cur.y = Math.min(cur.y, base - size)
    if (it.hasEOL) flush()
  }
  flush()
  return { lines, text }
}

/** Image area (in page units²), image count and vector segment count from the operator list. */
async function drawingFacts(page: Awaited<ReturnType<PDFDocumentProxy['getPage']>>) {
  const ops = await page.getOperatorList()
  let det = 1
  const stack: number[] = []
  let imageArea = 0
  let imageCount = 0
  let drawingCount = 0
  for (let i = 0; i < ops.fnArray.length; i++) {
    const fn = ops.fnArray[i]
    const args = ops.argsArray[i] as unknown[] | null
    if (fn === OPS.save) stack.push(det)
    else if (fn === OPS.restore) det = stack.pop() ?? 1
    else if (fn === OPS.transform && args) {
      const [a, b, c, d] = args as number[]
      det *= a * d - b * c
    } else if (IMAGE_OPS.has(fn)) {
      imageCount++
      imageArea += Math.abs(det)
    } else if (IMAGE_GROUP_OPS.has(fn) && args) {
      const n = Array.isArray(args[0]) ? (args[0] as unknown[]).length : 1
      imageCount += n
      imageArea += n * Math.abs(det)
    } else if (fn === OPS.paintImageXObjectRepeat && args) {
      const [, sx, sy, positions] = args as [unknown, number, number, ArrayLike<number>]
      const n = Math.max(1, Math.floor((positions?.length ?? 2) / 2))
      imageCount += n
      imageArea += n * Math.abs(sx * sy * det)
    } else if (fn === OPS.constructPath && args) {
      const data = Array.isArray(args[1]) ? (args[1] as Array<ArrayLike<number> | null>)[0] : null
      drawingCount += countSegments(data)
    }
  }
  return { imageArea, imageCount, drawingCount }
}

export async function pageFacts(doc: PDFDocumentProxy, n: number, withDrawings: boolean): Promise<PageFacts> {
  const page = await doc.getPage(n)
  try {
    const vp = page.getViewport({ scale: 1 })
    const content = await page.getTextContent()
    const items = content.items.filter((it): it is TextItem => 'str' in it)
    const { lines, text } = textLines(items, vp.transform)
    const drawn = withDrawings ? await drawingFacts(page) : { imageArea: 0, imageCount: 0, drawingCount: 0 }
    return {
      number: n,
      width: vp.width,
      height: vp.height,
      text,
      lines,
      imageArea: Math.min(drawn.imageArea, vp.width * vp.height),
      imageCount: drawn.imageCount,
      drawingCount: drawn.drawingCount,
    }
  } finally {
    page.cleanup()
  }
}

interface RawOutlineNode {
  title: string
  dest: string | unknown[] | null
  items: RawOutlineNode[]
}

/** Flatten PDF bookmarks to (level, title, page). */
export async function bookmarks(doc: PDFDocumentProxy): Promise<Array<{ level: number; title: string; page: number | null }>> {
  const root = ((await doc.getOutline()) ?? []) as unknown as RawOutlineNode[]
  const out: Array<{ level: number; title: string; page: number | null }> = []
  const resolve = async (dest: RawOutlineNode['dest']): Promise<number | null> => {
    try {
      const arr = typeof dest === 'string' ? await doc.getDestination(dest) : dest
      if (!Array.isArray(arr) || arr.length === 0) return null
      const ref = arr[0]
      if (typeof ref === 'number') return ref + 1
      return (await doc.getPageIndex(ref as Parameters<PDFDocumentProxy['getPageIndex']>[0])) + 1
    } catch {
      return null
    }
  }
  const walk = async (nodes: RawOutlineNode[], level: number) => {
    for (const node of nodes) {
      out.push({ level, title: String(node.title ?? ''), page: await resolve(node.dest) })
      if (node.items?.length && out.length < 2000) await walk(node.items, level + 1)
    }
  }
  await walk(root, 1)
  return out
}

/**
 * Ingest a whole document. `full` = everything the document row needs (outline,
 * kind, visual-heavy pages); `text` = page text only, for the search index on open.
 * A page that fails is recorded as empty and visual-heavy; it never fails the document.
 */
export async function ingestDocument(
  doc: PDFDocumentProxy,
  filename: string,
  mode: IngestMode,
  onProgress?: (done: number, total: number) => void,
): Promise<IngestResult> {
  const total = doc.numPages
  if (total === 0) throw new IngestError('no_pages', 'This PDF has no pages.')
  if (total > MAX_PAGES) throw new IngestError('too_many_pages', `This PDF has ${total} pages; the limit is ${MAX_PAGES}.`)
  const pages: PageInfo[] = []
  for (let n = 1; n <= total; n++) {
    try {
      pages.push(analysePage(await pageFacts(doc, n, mode === 'full')))
    } catch {
      pages.push({ number: n, width: 0, height: 0, text: '', visualHeavy: true, title: null, imageCount: 0, drawingCount: 0 })
    }
    onProgress?.(n, total)
  }
  const outline = mode === 'full' ? buildOutline(await bookmarks(doc), pages) : []
  return {
    pageCount: total,
    pages,
    outline,
    kind: guessKind(filename, pages),
    visualPages: mode === 'full' ? pages.filter((p) => p.visualHeavy).map((p) => p.number) : [],
  }
}
