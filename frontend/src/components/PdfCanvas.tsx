import { Document, Page, pdfjs } from 'react-pdf'
import 'react-pdf/dist/Page/TextLayer.css'

// Must be set in the same module that renders <Document>/<Page> (react-pdf docs).
pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url,
).toString()

interface Props {
  fileUrl: string
  page: number
  width: number
  onNumPages?: (n: number) => void
}

/** pdf.js rendering with a selectable text layer (later: highlight → ask tutor, F-14). */
export default function PdfCanvas({ fileUrl, page, width, onNumPages }: Props) {
  return (
    <Document
      file={fileUrl}
      suspense={false}
      onLoadSuccess={({ numPages }) => onNumPages?.(numPages)}
      loading={<p className="p-8 text-slate-500">Loading PDF…</p>}
      error={<p className="p-8 text-red-600">Could not load this PDF.</p>}
    >
      <Page
        pageNumber={page}
        width={width}
        renderAnnotationLayer={false}
        renderTextLayer
        className="shadow-lg"
        loading={<div style={{ width, height: width * 0.7 }} className="bg-white" />}
      />
    </Document>
  )
}
