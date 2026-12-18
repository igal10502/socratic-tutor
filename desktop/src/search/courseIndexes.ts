// The search index of every document in a course (F-25), built on first search
// and shared with the reader (same keys). Text Claude read from scanned pages is
// loaded first, so those pages are searchable too.
import type { Repo, StudyDoc } from '../lib/model.ts'
import type { Platform } from '../platform/types.ts'
import { validateVision } from '../tutor/calls.ts'
import type { DocIndex } from './courseSearch.ts'
import { getIndex, rememberPageText } from './docIndex.ts'

export const indexKeyFor = (d: StudyDoc) => `${d.id}:${d.assetId}`

export async function loadCourseIndexes(
  deps: { platform: Platform; repo: Repo },
  docs: StudyDoc[],
  onProgress?: (done: number, total: number) => void,
): Promise<{ indexes: DocIndex[]; failed: string[] }> {
  const indexes: DocIndex[] = []
  const failed: string[] = []
  onProgress?.(0, docs.length)
  for (const [i, d] of docs.entries()) {
    try {
      const key = indexKeyFor(d)
      const records = await deps.repo.listPages(d.id).catch(() => [])
      for (const r of records) {
        const ocr = validateVision(r.vision)?.ocrText
        if (ocr) rememberPageText(key, r.n, ocr)
      }
      const bytes = await deps.platform.files.load(d.assetId)
      indexes.push({ docId: d.id, docName: d.filename, index: await getIndex(key, bytes, d.filename) })
    } catch {
      failed.push(d.filename)
    }
    onProgress?.(i + 1, docs.length)
  }
  return { indexes, failed }
}
