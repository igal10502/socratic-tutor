// F-01 + F-02: add files to a course. Per file: detect its type; convert anything
// that isn't a PDF (PowerPoint, Word, images, text) to a PDF in the browser; ingest
// it (worker); upload the PDF as an asset; then write the document row. A failure on
// one file never stops the others. If the row can't be written, the uploaded asset
// is removed again.
import { describeError, isPlatformError } from '../platform/errors.ts'
import type { FileLimits, Platform } from '../platform/types.ts'
import type { ConvertProgress, ConvertResult } from '../convert/index.ts'
import { detectFile, type FileKind } from '../convert/detect.ts'
import type { IngestResult } from '../ingest/extract.ts'
import type { IngestOptions } from '../ingest/index.ts'
import { newId, type Repo, type StudyDoc } from './model.ts'

const mb = (bytes: number) => `${Math.round(bytes / 1024 / 1024)} MB`
const sizeOf = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`
/** "the limit is 200 MB per PDF" / "the limit is 20 MB per PDF (claude.ai’s storage limit)" */
const pdfLimitText = (l: FileLimits) => `the limit is ${mb(l.pdfBytes)} per PDF${l.why ? ` (${l.why})` : ''}`

export type IngestFn = (bytes: ArrayBuffer, filename: string, mode: 'full', opts: IngestOptions) => Promise<IngestResult>
export type ConvertFn = (file: File, kind: Exclude<FileKind, 'pdf'>, onProgress?: (p: ConvertProgress) => void) => Promise<ConvertResult>

export type FileStatus =
  | { state: 'waiting' }
  | { state: 'converting'; kind: Exclude<FileKind, 'pdf'>; done: number; total: number }
  | { state: 'reading'; done: number; total: number }
  | { state: 'uploading' }
  | { state: 'saving' }
  | { state: 'done'; doc: StudyDoc }
  | { state: 'rejected'; reason: string }

function reason(e: unknown, limits: FileLimits): string {
  if (isPlatformError(e)) {
    switch (e.code) {
      case 'too_large':
        return `It is too big: ${pdfLimitText(limits)}.`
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
      case 'convert_failed':
        return e.message
    }
    return describeError(e)
  }
  if (e instanceof Error && e.message) {
    return (e as { code?: string }).code === 'convert_failed' ? e.message : `Couldn’t read this file: ${e.message}`
  }
  const msg = (e as { message?: unknown } | null)?.message
  return typeof msg === 'string' && msg ? msg : 'Something went wrong while adding this file.'
}

export async function addFiles(
  deps: { platform: Platform; repo: Repo; ingest: IngestFn; convert: ConvertFn },
  courseId: string,
  files: File[],
  onStatus: (index: number, status: FileStatus) => void,
): Promise<StudyDoc[]> {
  const added: StudyDoc[] = []
  const limits = deps.platform.fileLimits
  for (let i = 0; i < files.length; i++) {
    const file = files[i]
    const reject = (why: string) => onStatus(i, { state: 'rejected', reason: why })
    if (file.size === 0) {
      reject('The file is empty.')
      continue
    }
    let assetId: string | null = null
    try {
      const detected = detectFile(file.name, new Uint8Array(await file.slice(0, 4096).arrayBuffer()))
      if (!detected.ok) {
        reject(detected.reason)
        continue
      }
      const kind = detected.kind
      const limit = kind === 'pdf' ? limits.pdfBytes : limits.convertBytes
      if (file.size > limit) {
        reject(
          kind === 'pdf'
            ? `It is ${sizeOf(file.size)}; ${pdfLimitText(limits)}.`
            : `It is ${sizeOf(file.size)}; files to convert are limited to ${mb(limits.convertBytes)}.`,
        )
        continue
      }

      let pdf: ArrayBuffer
      let visualOverride: number[] | null = null
      if (kind === 'pdf') {
        pdf = await file.arrayBuffer()
      } else {
        onStatus(i, { state: 'converting', kind, done: 0, total: 0 })
        const converted = await deps.convert(file, kind, (p) => onStatus(i, { state: 'converting', kind, ...p }))
        if (converted.pdf.byteLength > limits.pdfBytes) {
          reject(`Converted, it is ${sizeOf(converted.pdf.byteLength)}; ${pdfLimitText(limits)}. Split the file, or export a smaller PDF and add that.`)
          continue
        }
        pdf = converted.pdf.slice().buffer
        // The converted PDF is all page images, so judge visuals from the rendered content.
        visualOverride = converted.visualPages
      }

      onStatus(i, { state: 'reading', done: 0, total: 0 })
      const info = await deps.ingest(pdf, file.name, 'full', {
        onProgress: (done, total) => onStatus(i, { state: 'reading', done, total }),
      })
      onStatus(i, { state: 'uploading' })
      const blob = kind === 'pdf' && file.type === 'application/pdf' ? file : new Blob([pdf], { type: 'application/pdf' })
      const stored = await deps.platform.files.upload(blob)
      assetId = stored.id
      onStatus(i, { state: 'saving' })
      const now = Date.now()
      const doc: StudyDoc = {
        id: newId(),
        courseId,
        filename: file.name,
        assetId: stored.id,
        sizeBytes: blob.size,
        pageCount: info.pageCount,
        kind: kind === 'pptx' ? 'slides' : info.kind,
        outline: info.outline,
        visualPages: visualOverride ?? info.visualPages,
        lastPage: 1,
        createdAt: now,
        lastOpenedAt: null,
        ...(kind === 'pdf' ? {} : { source: kind }),
      }
      await deps.repo.saveDoc(doc)
      assetId = null
      added.push(doc)
      onStatus(i, { state: 'done', doc })
    } catch (e) {
      if (assetId) await deps.platform.files.delete(assetId).catch(() => undefined)
      reject(reason(e, limits))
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
  for (const key of await deps.repo.listNoteKeys(doc.id).catch(() => [])) await deps.repo.deleteKey(key).catch(() => undefined)
  if (doc.assetId) await deps.platform.files.delete(doc.assetId).catch(() => undefined)
}

export async function deleteCourse(deps: { platform: Platform; repo: Repo }, courseId: string): Promise<void> {
  for (const doc of await deps.repo.listDocs(courseId)) await deleteDocument(deps, doc)
  await deps.repo.deleteCourse(courseId)
}
