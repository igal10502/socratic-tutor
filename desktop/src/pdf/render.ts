// Page images for the tutor (SPEC.md 4.1, 5): rendered on demand, never stored.
// JPEG, about 1600 px on the long edge, quality 0.85 (the platform downsizes to
// about 1.2 MP anyway). Figure crops come from the same render.
import type { PDFDocumentProxy } from 'pdfjs-dist'

export const LONG_EDGE = 1600
export const JPEG_QUALITY = 0.85

function toJpeg(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode the page image'))), 'image/jpeg', JPEG_QUALITY),
  )
}

export async function renderPageCanvas(pdf: PDFDocumentProxy, n: number, longEdge = LONG_EDGE): Promise<HTMLCanvasElement> {
  const page = await pdf.getPage(n)
  const base = page.getViewport({ scale: 1 })
  const viewport = page.getViewport({ scale: longEdge / Math.max(base.width, base.height) })
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(viewport.width)
  canvas.height = Math.round(viewport.height)
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#ffffff' // JPEG has no transparency: paint the page white first
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  await page.render({ canvas, viewport }).promise
  return canvas
}

export async function pageJpeg(pdf: PDFDocumentProxy, n: number): Promise<Blob> {
  return toJpeg(await renderPageCanvas(pdf, n))
}

/** Pixel rectangle for a fractional bbox, padded a little and kept inside the canvas. */
export function cropRect(
  bbox: [number, number, number, number],
  width: number,
  height: number,
  pad = 0.02,
): { x: number; y: number; w: number; h: number } {
  const [bx, by, bw, bh] = bbox
  const x0 = Math.max(0, bx - pad)
  const y0 = Math.max(0, by - pad)
  const x1 = Math.min(1, bx + bw + pad)
  const y1 = Math.min(1, by + bh + pad)
  return {
    x: Math.round(x0 * width),
    y: Math.round(y0 * height),
    w: Math.max(1, Math.round((x1 - x0) * width)),
    h: Math.max(1, Math.round((y1 - y0) * height)),
  }
}

/** The whole page and the figure cropped from it, both as JPEG. */
export async function pageAndCropJpeg(
  pdf: PDFDocumentProxy,
  n: number,
  bbox: [number, number, number, number] | null,
): Promise<Blob[]> {
  const canvas = await renderPageCanvas(pdf, n)
  const page = await toJpeg(canvas)
  if (!bbox) return [page]
  const r = cropRect(bbox, canvas.width, canvas.height)
  const crop = document.createElement('canvas')
  crop.width = r.w
  crop.height = r.h
  crop.getContext('2d')!.drawImage(canvas, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h)
  return [page, await toJpeg(crop)]
}

/** A page with (almost) no text layer: a scan or a photo (F-22). */
export function isTextless(text: string): boolean {
  return text.replace(/\s+/g, '').length < 20
}

/** Plain page text from pdf.js, for the tutor's context (re-extracted, never stored). */
export async function pageText(pdf: PDFDocumentProxy, n: number): Promise<string> {
  const page = await pdf.getPage(n)
  const content = await page.getTextContent()
  return content.items.map((it) => ('str' in it ? it.str + (it.hasEOL ? '\n' : '') : '')).join('')
}
