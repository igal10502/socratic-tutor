// F-01 + F-02: add PDFs to a course. Per file: check it, ingest it (worker), upload
// the bytes as an asset, then write the document row. A failure on one file never
// stops the others. If the row can't be written, the uploaded asset is removed again.
import { describeError, isPlatformError } from '../platform/errors.ts'
import type { Platform } from '../platform/types.ts'
import type { IngestResult } from '../ingest/extract.ts'
import type { IngestOptions } from '../ingest/index.ts'
import { newId, type Repo, type StudyDoc } from './model.ts'

export const MAX_PDF_BYTES = 20 * 1024 * 1024

export type IngestFn = (bytes: ArrayBuffer, filename: string, mode: 'full', opts: IngestOptions) => Promise<IngestResult>

export type FileStatus =
  | { state: 'waiting' }
  | { state: 'reading'; done: number; total: number }
  | { state: 'uploading' }
  | { state: 'saving' }
  | { state: 'done'; doc: StudyDoc }
  | { state: 'rejected'; reason: string }

export function looksLikePdf(file: File, head: Uint8Array): boolean {
  const named = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')
  const magic = new TextDecoder('latin1').decode(head.subarray(0, 1024)).includes('%PDF-')
  return named && magic
}

function reason(e: unknown): string {
  if (isPlatformError(e)) {
    switch (e.code) {
      case 'too_large':
        return 'It is over 20 MB, the limit per PDF here.'
      case 'quota_or_state':
        return 'Storage for this artifact is full. Delete a document to make room.'
      case 'unsupported_type':
        return 'The file was not accepted as a PDF.'
      case 'quota_exceeded':
        return 'There is no room for more records in this artifact.'
      case 'password':
      case 'no_pages':
      case 'too_many_pages':
      case 'invalid_pdf':
      case 'failed':
        return e.message
    }
    return describeError(e)
  }
  if (e instanceof Error) return e.message
  const msg = (e as { message?: unknown } | null)?.message
  return typeof msg === 'string' && msg ? msg : 'Something went wrong while adding this PDF.'
}

export async function addPdfs(
  deps: { platform: Platform; repo: Repo; ingest: IngestFn },
  courseId: string,
  files: File[],
  onStatus: (index: number, status: FileStatus) => void,
): Promise<StudyDoc[]> {
  const added: StudyDoc[] = []
  for (let i = 0; i < files.length; i++) {
    const file = files[i]
    const reject = (why: string) => onStatus(i, { state: 'rejected', reason: why })
    if (file.size > MAX_PDF_BYTES) {
      reject(`It is ${(file.size / 1024 / 1024).toFixed(1)} MB; the limit here is 20 MB per PDF (the artifact storage cap).`)
      continue
    }
    if (file.size === 0) {
      reject('The file is empty.')
      continue
    }
    let assetId: string | null = null
    try {
      const bytes = await file.arrayBuffer()
      if (!looksLikePdf(file, new Uint8Array(bytes, 0, Math.min(1024, bytes.byteLength)))) {
        reject('This is not a PDF.')
        continue
      }
      onStatus(i, { state: 'reading', done: 0, total: 0 })
      const info = await deps.ingest(bytes, file.name, 'full', {
        onProgress: (done, total) => onStatus(i, { state: 'reading', done, total }),
      })
      onStatus(i, { state: 'uploading' })
      const blob = file.type === 'application/pdf' ? file : new Blob([bytes], { type: 'application/pdf' })
      const stored = await deps.platform.files.upload(blob)
      assetId = stored.id
      onStatus(i, { state: 'saving' })
      const now = Date.now()
      const doc: StudyDoc = {
        id: newId(),
        courseId,
        filename: file.name,
        assetId: stored.id,
        sizeBytes: file.size,
        pageCount: info.pageCount,
        kind: info.kind,
        outline: info.outline,
        visualPages: info.visualPages,
        lastPage: 1,
        createdAt: now,
        lastOpenedAt: null,
      }
      await deps.repo.saveDoc(doc)
      assetId = null
      added.push(doc)
      onStatus(i, { state: 'done', doc })
    } catch (e) {
      if (assetId) await deps.platform.files.delete(assetId).catch(() => undefined)
      reject(reason(e))
    }
  }
  return added
}

/**
 * D-4: remove the document's row first (the row is what makes it exist), then its
 * file. A failed file delete leaves an orphan asset, never a broken document.
 */
export async function deleteDocument(deps: { platform: Platform; repo: Repo }, doc: StudyDoc): Promise<void> {
  await deps.repo.deleteDoc(doc.id)
  // Cached page results go with it (best effort: orphans are invisible and harmless).
  for (const key of await deps.repo.listPageKeys(doc.id).catch(() => [])) await deps.repo.deleteKey(key).catch(() => undefined)
  if (doc.assetId) await deps.platform.files.delete(doc.assetId).catch(() => undefined)
}

export async function deleteCourse(deps: { platform: Platform; repo: Repo }, courseId: string): Promise<void> {
  for (const doc of await deps.repo.listDocs(courseId)) await deleteDocument(deps, doc)
  await deps.repo.deleteCourse(courseId)
}
