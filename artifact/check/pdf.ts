// pdf.js for the check page, set up exactly as the app will: bundled, worker loaded
// as one of the page's own files (same pattern as frontend/src/components/PdfCanvas.tsx).
import { getDocument, GlobalWorkerOptions, PDFWorker, type PDFDocumentProxy } from 'pdfjs-dist'

export const workerUrl = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString()
GlobalWorkerOptions.workerSrc = workerUrl

export interface OpenedPdf {
  doc: PDFDocumentProxy
  /** true when pdf.js runs in a real Worker, false when it fell back to the main thread. */
  realWorker: boolean
  destroy(): Promise<void>
}

export async function openPdf(bytes: Uint8Array): Promise<OpenedPdf> {
  const worker = new PDFWorker()
  await worker.promise
  const realWorker = typeof Worker !== 'undefined' && worker.port instanceof Worker
  // pdf.js transfers the buffer to the worker, so hand it a copy.
  const task = getDocument({ data: bytes.slice(), worker })
  const doc = await task.promise
  return {
    doc,
    realWorker,
    destroy: async () => {
      await task.destroy()
      worker.destroy()
    },
  }
}

export async function pageText(doc: PDFDocumentProxy, n: number): Promise<string> {
  const page = await doc.getPage(n)
  const content = await page.getTextContent()
  return content.items
    .map((it) => ('str' in it ? it.str : ''))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Render a page to a JPEG Blob, ~1600 px on the long edge, quality 0.85 (SPEC.md 4.1). */
export async function pageJpeg(doc: PDFDocumentProxy, n: number, longEdge = 1600): Promise<Blob> {
  const page = await doc.getPage(n)
  const base = page.getViewport({ scale: 1 })
  const viewport = page.getViewport({ scale: longEdge / Math.max(base.width, base.height) })
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(viewport.width)
  canvas.height = Math.round(viewport.height)
  await page.render({ canvas, viewport }).promise
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('canvas.toBlob returned null'))), 'image/jpeg', 0.85),
  )
}
