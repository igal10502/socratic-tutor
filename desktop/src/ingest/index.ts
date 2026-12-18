// Run ingest off the main thread (F-02). One worker per call; if the worker cannot
// start, the same code runs here with pdf.js's own worker instead.
import type { IngestMode, IngestResult } from './extract.ts'
import { errorFrom, isIngestMessage, TAG, type IngestErrorCode } from './protocol.ts'

export type { IngestResult } from './extract.ts'

export interface IngestFailure {
  code: IngestErrorCode | 'cancelled'
  message: string
}

export interface IngestOptions {
  onProgress?: (done: number, total: number) => void
  signal?: AbortSignal
}

async function inThread(bytes: ArrayBuffer, filename: string, mode: IngestMode, opts: IngestOptions) {
  const [{ loadPdf }, { ingestDocument }] = await Promise.all([import('../pdf/pdfjs.ts'), import('./extract.ts')])
  const task = loadPdf(bytes)
  try {
    return await ingestDocument(await task.promise, filename, mode, opts.onProgress)
  } catch (e) {
    throw errorFrom(e) satisfies IngestFailure
  } finally {
    await task.destroy().catch(() => undefined)
  }
}

export function ingestPdf(bytes: ArrayBuffer, filename: string, mode: IngestMode, opts: IngestOptions = {}): Promise<IngestResult> {
  return new Promise<IngestResult>((resolve, reject) => {
    if (opts.signal?.aborted) return reject({ code: 'cancelled', message: 'cancelled' } satisfies IngestFailure)
    let worker: Worker
    try {
      worker = new Worker(new URL('./ingest.worker.ts', import.meta.url), { type: 'module', name: 'studydesk-ingest' })
    } catch {
      inThread(bytes, filename, mode, opts).then(resolve, reject)
      return
    }
    let started = false
    const finish = () => {
      worker.terminate()
      opts.signal?.removeEventListener('abort', onAbort)
    }
    const onAbort = () => {
      finish()
      reject({ code: 'cancelled', message: 'cancelled' } satisfies IngestFailure)
    }
    opts.signal?.addEventListener('abort', onAbort, { once: true })
    worker.onmessage = (e: MessageEvent<unknown>) => {
      const m = e.data
      if (!isIngestMessage(m)) return
      started = true
      if (m.type === 'progress') opts.onProgress?.(m.done, m.total)
      else if (m.type === 'done') {
        finish()
        resolve(m.result)
      } else {
        finish()
        reject({ code: m.code, message: m.message } satisfies IngestFailure)
      }
    }
    worker.onerror = (e) => {
      finish()
      if (!started) {
        // The worker script failed to load or start: do the work here instead.
        e.preventDefault()
        inThread(bytes, filename, mode, opts).then(resolve, reject)
      } else reject({ code: 'failed', message: e.message || 'ingest worker failed' } satisfies IngestFailure)
    }
    const copy = bytes.slice(0)
    worker.postMessage({ tag: TAG, bytes: copy, filename, mode }, [copy])
  })
}
