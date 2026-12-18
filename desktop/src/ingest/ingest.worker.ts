/// <reference lib="webworker" />
// Ingest Web Worker (F-02): pdf.js runs entirely in this thread. Importing the pdf.js
// worker bundle sets globalThis.pdfjsWorker, so getDocument uses it in-thread
// instead of spawning another worker.
import 'pdfjs-dist/build/pdf.worker.min.mjs'
import { getDocument } from 'pdfjs-dist'
import { ingestDocument } from './extract.ts'
import { errorFrom, TAG, type IngestMessage, type IngestRequest } from './protocol.ts'

type Untagged = IngestMessage extends infer M ? (M extends unknown ? Omit<M, 'tag'> : never) : never
const post = (m: Untagged) => (self as unknown as Worker).postMessage({ ...m, tag: TAG })

self.addEventListener('message', async (e: MessageEvent<IngestRequest & { tag?: string }>) => {
  if (e.data?.tag !== TAG) return // pdf.js's own messages
  const { bytes, filename, mode } = e.data
  const task = getDocument({ data: new Uint8Array(bytes) })
  try {
    const doc = await task.promise
    const result = await ingestDocument(doc, filename, mode, (done, total) => post({ type: 'progress', done, total }))
    post({ type: 'done', result })
  } catch (err) {
    post({ type: 'error', ...errorFrom(err) })
  } finally {
    await task.destroy().catch(() => undefined)
  }
})
