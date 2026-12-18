// One pdf.js setup for the page: bundled, worker loaded as one of the page's own
// files (proven on claude.ai by the A0 check, PLATFORM-NOTES V9). A `?url` import
// rather than frontend/'s `new URL('pdfjs-dist/…', import.meta.url)`, because the
// dev server does not resolve a bare package path inside new URL(). react-pdf shares
// this pdfjs-dist instance.
import { getDocument, GlobalWorkerOptions, type PDFDocumentLoadingTask } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

GlobalWorkerOptions.workerSrc = workerUrl

/** Open PDF bytes. pdf.js transfers the buffer it is given, so it gets a copy. */
export function loadPdf(bytes: ArrayBuffer): PDFDocumentLoadingTask {
  return getDocument({ data: new Uint8Array(bytes.slice(0)) })
}
