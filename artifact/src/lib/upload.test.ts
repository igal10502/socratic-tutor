import { describe, expect, it, vi } from 'vitest'
import type { IngestResult } from '../ingest/extract.ts'
import { createDevPlatform } from '../platform/devPlatform.ts'
import { memoryKV } from '../platform/kv.ts'
import { makeTinyPdf } from '../pdf/tinyPdf.ts'
import { newId, repo } from './model.ts'
import { addPdfs, deleteCourse, looksLikePdf, MAX_PDF_BYTES, type FileStatus, type IngestFn } from './upload.ts'

const RESULT: IngestResult = {
  pageCount: 2,
  pages: [],
  outline: [{ level: 1, title: 'Intro', page: 1, source: 'toc' }],
  kind: 'slides',
  visualPages: [2],
}

const pdfFile = (name = 'lecture.pdf') =>
  new File([makeTinyPdf({ pages: [{ lines: ['a'] }, { lines: ['b'] }] }).slice().buffer], name, { type: 'application/pdf' })

async function setup(ingest: IngestFn = async (_b, _n, _m, o) => (o.onProgress?.(2, 2), RESULT)) {
  const platform = await createDevPlatform({ storeKV: memoryKV(), fileKV: memoryKV(), latencyMs: 0 })
  const r = repo(platform.store)
  const statuses: Array<[number, FileStatus]> = []
  const run = (files: File[]) => addPdfs({ platform, repo: r, ingest }, 'c1', files, (i, s) => statuses.push([i, s]))
  return { platform, r, statuses, run }
}

describe('addPdfs', () => {
  it('ingests, uploads and saves a document row', async () => {
    const { platform, r, statuses, run } = await setup()
    const [doc] = await run([pdfFile()])
    expect(doc).toMatchObject({ courseId: 'c1', filename: 'lecture.pdf', pageCount: 2, kind: 'slides', visualPages: [2], lastPage: 1 })
    expect(await r.getDoc(doc.id)).toEqual(doc)
    expect((await platform.files.load(doc.assetId)).byteLength).toBe(doc.sizeBytes)
    expect(statuses.map(([, s]) => s.state)).toEqual(['reading', 'reading', 'uploading', 'saving', 'done'])
  })

  it('rejects files over 20 MB, non-PDFs and empty files, and carries on', async () => {
    const { statuses, run } = await setup()
    const big = new File(['x'], 'big.pdf', { type: 'application/pdf' })
    Object.defineProperty(big, 'size', { value: MAX_PDF_BYTES + 1 })
    const added = await run([big, new File(['hello'], 'notes.txt', { type: 'text/plain' }), new File([], 'empty.pdf'), pdfFile()])
    expect(added).toHaveLength(1)
    const rejected = statuses.filter(([, s]) => s.state === 'rejected') as Array<[number, { state: 'rejected'; reason: string }]>
    expect(rejected.map(([i]) => i)).toEqual([0, 1, 2])
    expect(rejected[0][1].reason).toMatch(/limit here is 20 MB/)
    expect(rejected[1][1].reason).toBe('This is not a PDF.')
  })

  it('reports ingest failures such as a password-protected PDF', async () => {
    const { statuses, run } = await setup(async () => {
      throw { code: 'password', message: 'This PDF is password-protected.' }
    })
    expect(await run([pdfFile()])).toEqual([])
    expect(statuses.at(-1)?.[1]).toEqual({ state: 'rejected', reason: 'This PDF is password-protected.' })
  })

  it('removes the uploaded file if the row cannot be saved', async () => {
    const { platform, r, statuses, run } = await setup()
    const del = vi.spyOn(platform.files, 'delete')
    vi.spyOn(r, 'saveDoc').mockRejectedValueOnce({ code: 'quota_exceeded', message: 'full' })
    expect(await run([pdfFile()])).toEqual([])
    expect(del).toHaveBeenCalledTimes(1)
    expect(statuses.at(-1)?.[1]).toMatchObject({ state: 'rejected', reason: 'There is no room for more records in this artifact.' })
  })

  it('reports the upload being unavailable', async () => {
    const platform = await createDevPlatform({ storeKV: memoryKV(), fileKV: memoryKV(), latencyMs: 0, unavailable: ['assets'] })
    const statuses: FileStatus[] = []
    await addPdfs({ platform, repo: repo(platform.store), ingest: async () => RESULT }, 'c1', [pdfFile()], (_i, s) => statuses.push(s))
    expect(statuses.at(-1)).toMatchObject({ state: 'rejected', reason: expect.stringMatching(/not available/) })
  })
})

describe('deleting', () => {
  it('removes rows first, then files, then the course', async () => {
    const { platform, r, run } = await setup()
    await r.saveCourse({ id: 'c1', name: 'x', mode: 'course', deadline: null, teachingLanguage: 'auto', createdAt: 1, lastOpenedAt: null })
    const docs = await run([pdfFile('a.pdf'), pdfFile('b.pdf')])
    const order: string[] = []
    vi.spyOn(r, 'deleteDoc').mockImplementation(async (id) => void order.push(`row ${id}`))
    vi.spyOn(platform.files, 'delete').mockImplementation(async (id) => void order.push(`file ${id}`))
    await deleteCourse({ platform, repo: r }, 'c1')
    expect(order).toHaveLength(4)
    for (const d of docs) {
      // Each row goes first, immediately followed by its file (D-4).
      const i = order.indexOf(`row ${d.id}`)
      expect(order[i + 1]).toBe(`file ${d.assetId}`)
    }
    expect(await r.getCourse('c1')).toBeNull()
    expect(newId()).toMatch(/^[0-9a-f-]{36}$/)
  })
})

describe('looksLikePdf', () => {
  it('needs both a PDF name or type and the %PDF- signature', () => {
    const head = new TextEncoder().encode('%PDF-1.4\n')
    expect(looksLikePdf(new File([], 'a.pdf'), head)).toBe(true)
    expect(looksLikePdf(new File([], 'a.bin', { type: 'application/pdf' }), head)).toBe(true)
    expect(looksLikePdf(new File([], 'a.txt'), head)).toBe(false)
    expect(looksLikePdf(new File([], 'a.pdf'), new TextEncoder().encode('hello'))).toBe(false)
  })
})
