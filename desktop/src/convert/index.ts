// Turn PowerPoint, Word, image and text files into a PDF in the browser, so the
// rest of StudyDesk (reader, ingest, search, vision, tutor) keeps working on PDFs.
// Each slide or page becomes a page image plus an invisible text layer. Slides are
// drawn by our own PowerPoint renderer (pptx/); Word and text go through the DOM.
// Everything here loads lazily: only when a non-PDF file is added.
import type { FileKind } from './detect.ts'
import type { PageImage } from './pdfBuilder.ts'

/** The converted PDF must fit the assets cap (SPEC.md 4.3). */
export const MAX_CONVERTED_BYTES = 20 * 1024 * 1024
/** Office and text inputs can be larger than their PDF (the PDF is what's stored). */
export const MAX_INPUT_BYTES = 60 * 1024 * 1024
const PX_TO_PT = 0.75
/** Slides are drawn this many px on their long edge (the platform downsizes to ~1.2 MP for Claude). */
const SLIDE_LONG_EDGE = 1600

function canvasJpeg(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? b.arrayBuffer().then((buf) => resolve(new Uint8Array(buf)), reject) : reject(new Error('Could not encode a slide image'))),
      'image/jpeg',
      0.85,
    ),
  )
}
const TEXT_CHARS_VISUAL = 300 // same rule as ingest/analyse.ts
const VISUAL_SHARE = 0.2

export interface ConvertResult {
  pdf: Uint8Array
  pageCount: number
  /** Visual-heavy pages, judged from the rendered content (the PDF is all images). */
  visualPages: number[]
}

export interface ConvertProgress {
  done: number
  total: number
}

export class ConvertError extends Error {
  readonly code = 'convert_failed'
}

async function loadFonts() {
  const [latin, hebrew] = await Promise.all([
    import('@expo-google-fonts/noto-sans/400Regular/NotoSans_400Regular.ttf?inline'),
    import('@expo-google-fonts/noto-sans-hebrew/400Regular/NotoSansHebrew_400Regular.ttf?inline'),
  ])
  const bytes = (dataUrl: string) => {
    const bin = atob(dataUrl.slice(dataUrl.indexOf(',') + 1))
    return Uint8Array.from(bin, (c) => c.charCodeAt(0))
  }
  return { latin: bytes(latin.default), hebrew: bytes(hebrew.default) }
}

function toPage(c: { jpeg: Uint8Array; width: number; height: number; runs: PageImage['runs'] }): PageImage {
  return {
    image: c.jpeg,
    format: 'jpeg',
    widthPt: c.width * PX_TO_PT,
    heightPt: c.height * PX_TO_PT,
    runs: c.runs.map((r) => ({ text: r.text, x: r.x * PX_TO_PT, y: r.y * PX_TO_PT, w: r.w * PX_TO_PT, h: r.h * PX_TO_PT })),
  }
}

async function imagePage(file: File): Promise<PageImage> {
  const bitmap = await createImageBitmap(file)
  try {
    // Long edge ≤ 2000 px; the page is sized so its long edge is an A4 long edge.
    const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('encode failed'))), 'image/jpeg', 0.88))
    const pt = 842 / Math.max(canvas.width, canvas.height)
    return { image: new Uint8Array(await blob.arrayBuffer()), format: 'jpeg', widthPt: canvas.width * pt, heightPt: canvas.height * pt, runs: [] }
  } finally {
    bitmap.close()
  }
}

export async function convertToPdf(
  file: File,
  kind: Exclude<FileKind, 'pdf'>,
  onProgress?: (p: ConvertProgress) => void,
): Promise<ConvertResult> {
  const [{ buildPdf }, office, capture] = await Promise.all([import('./pdfBuilder.ts'), import('./office.ts'), import('./capture.ts')])
  const pages: PageImage[] = []
  const visual: boolean[] = []
  const add = (c: Awaited<ReturnType<typeof capture.captureElement>>) => {
    pages.push(toPage(c))
    visual.push(c.visualShare >= VISUAL_SHARE || c.textChars < TEXT_CHARS_VISUAL)
  }

  if (kind === 'image') {
    onProgress?.({ done: 0, total: 1 })
    pages.push(await imagePage(file))
    visual.push(true)
    onProgress?.({ done: 1, total: 1 })
  } else if (kind === 'pptx') {
    // Our own renderer draws each slide straight onto a canvas (D-27).
    const { openPresentation } = await import('./pptx/index.ts')
    const deck = await openPresentation(await file.arrayBuffer())
    if (deck.count === 0) throw new ConvertError('No slides could be read from this PowerPoint file.')
    const scale = SLIDE_LONG_EDGE / Math.max(deck.widthPx, deck.heightPx)
    const canvas = document.createElement('canvas')
    for (let i = 0; i < deck.count; i++) {
      onProgress?.({ done: i, total: deck.count })
      const r = await deck.render(i, canvas, scale)
      const jpeg = await canvasJpeg(canvas)
      add({ jpeg, width: deck.widthPx, height: deck.heightPx, runs: r.runs, visualShare: r.visualShare, textChars: r.textChars })
      // Let the page repaint (progress) between slides.
      await new Promise((res) => setTimeout(res, 0))
    }
    onProgress?.({ done: deck.count, total: deck.count })
  } else {
    const host = office.offscreenHost()
    try {
      const rendered =
          kind === 'docx'
            ? await office.renderDocx(host, await file.arrayBuffer())
            : await office.renderText(host, await file.text(), kind === 'markdown')
        if (rendered.length === 0) throw new ConvertError('Nothing could be read from this file.')
        // Progress counts rendered sections; a long section can add several pages.
        for (const [i, page] of rendered.entries()) {
          onProgress?.({ done: i, total: rendered.length })
          for (const c of await capture.capturePages(page.el, page.pageHeight, { margins: page.margins })) add(c)
        }
        onProgress?.({ done: rendered.length, total: rendered.length })
    } finally {
      host.remove()
    }
  }

  const needsFonts = pages.some((p) => p.runs.length > 0)
  const fonts = needsFonts ? await loadFonts() : { latin: new Uint8Array(), hebrew: new Uint8Array() }
  const pdf = await buildPdf(pages, fonts, file.name.replace(/\.[^.]+$/, ''))
  if (pdf.byteLength > MAX_CONVERTED_BYTES) {
    throw new ConvertError(
      `Converted, it is ${(pdf.byteLength / 1024 / 1024).toFixed(1)} MB, over the 20 MB limit. Split the file, or export a smaller PDF and add that.`,
    )
  }
  return { pdf, pageCount: pages.length, visualPages: visual.flatMap((v, i) => (v ? [i + 1] : [])) }
}
