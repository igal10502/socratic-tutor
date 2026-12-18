import { describe, expect, it, vi } from 'vitest'
import type { IngestResult } from '../ingest/extract.ts'
import { createDevPlatform } from '../platform/devPlatform.ts'
import { memoryKV } from '../platform/kv.ts'
import { makeTinyPdf } from '../pdf/tinyPdf.ts'
import { newId, repo } from './model.ts'
import { DESKTOP_FILE_LIMITS, WEB_FILE_LIMITS, type FileLimits } from '../platform/types.ts'
import { addFiles, deleteCourse, type ConvertFn, type FileStatus, type IngestFn } from './upload.ts'

const RESULT: IngestResult = {
  pageCount: 2,
  pages: [],
  outline: [{ level: 1, title: 'Intro', page: 1, source: 'toc' }],
  kind: 'textbook',
  visualPages: [1, 2],
}

const tinyPdf = () => makeTinyPdf({ pages: [{ lines: ['a'] }, { lines: ['b'] }] })
const pdfFile = (name = 'lecture.pdf') => new File([tinyPdf().slice().buffer], name, { type: 'application/pdf' })
// A .pptx is a zip: only its first bytes matter for detection here (the converter is faked).
const pptxFile = () => new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3])], 'Lecture 6.pptx')

async function setup(opts: { ingest?: IngestFn; convert?: ConvertFn; limits?: FileLimits } = {}) {
  const ingest: IngestFn = opts.ingest ?? (async (_b, _n, _m, o) => (o.onProgress?.(2, 2), RESULT))
  const convert: ConvertFn =
    opts.convert ??
    (async (_f, _k, onProgress) => {
      onProgress?.({ done: 1, total: 2 })
      return { pdf: tinyPdf(), pageCount: 2, visualPages: [2] }
    })
  const dev = await createDevPlatform({ storeKV: memoryKV(), fileKV: memoryKV(), latencyMs: 0 })
  // The dev platform has the web edition's limits; a test can give it the desktop app's.
  const platform = opts.limits ? { ...dev, fileLimits: opts.limits, files: { ...dev.files, upload: (b: Blob) => dev.files.upload(b.size > WEB_FILE_LIMITS.pdfBytes ? b.slice(0, 64) : b) } } : dev
  const r = repo(platform.store)
  const statuses: Array<[number, FileStatus]> = []
  const run = (files: File[]) => addFiles({ platform, repo: r, ingest, convert }, 'c1', files, (i, s) => statuses.push([i, s]))
  return { platform, r, statuses, run }
}

describe('addFiles', () => {
  it('ingests, uploads and saves a PDF as it is', async () => {
    const { platform, r, statuses, run } = await setup()
    const [doc] = await run([pdfFile()])
    expect(doc).toMatchObject({ courseId: 'c1', filename: 'lecture.pdf', pageCount: 2, visualPages: [1, 2], lastPage: 1 })
    expect(doc.source).toBeUndefined()
    expect(await r.getDoc(doc.id)).toEqual(doc)
    expect((await platform.files.load(doc.assetId)).byteLength).toBe(doc.sizeBytes)
    expect(statuses.map(([, s]) => s.state)).toEqual(['reading', 'reading', 'uploading', 'saving', 'done'])
  })

  it('converts a PowerPoint first, stores the PDF and keeps the original name', async () => {
    const convert = vi.fn<ConvertFn>(async (_f, _k, onProgress) => {
      onProgress?.({ done: 1, total: 2 })
      return { pdf: tinyPdf(), pageCount: 2, visualPages: [2] }
    })
    const { platform, r, statuses, run } = await setup({ convert })
    const [doc] = await run([pptxFile()])
    expect(convert).toHaveBeenCalledWith(expect.any(File), 'pptx', expect.any(Function))
    expect(doc).toMatchObject({ filename: 'Lecture 6.pptx', source: 'pptx', kind: 'slides', visualPages: [2] })
    expect((await r.getDoc(doc.id))?.source).toBe('pptx')
    const stored = new Uint8Array(await platform.files.load(doc.assetId))
    expect(new TextDecoder().decode(stored.slice(0, 5))).toBe('%PDF-')
    expect(statuses.map(([, s]) => s.state).slice(0, 3)).toEqual(['converting', 'converting', 'reading'])
    expect(statuses[1][1]).toMatchObject({ state: 'converting', kind: 'pptx', done: 1, total: 2 })
  })

  it('desktop app: a 150 MB PDF is accepted, 201 MB is refused with the desktop limit', async () => {
    const { statuses, run } = await setup({ limits: DESKTOP_FILE_LIMITS })
    const large = pdfFile('big lecture.pdf')
    Object.defineProperty(large, 'size', { value: 150 * 1024 * 1024 })
    const huge = pdfFile('huge.pdf')
    Object.defineProperty(huge, 'size', { value: DESKTOP_FILE_LIMITS.pdfBytes + 1 })
    const added = await run([large, huge])
    expect(added.map((d) => d.filename)).toEqual(['big lecture.pdf'])
    const why = (statuses.find(([i, s]) => i === 1 && s.state === 'rejected')?.[1] as { reason: string }).reason
    expect(why).toMatch(/the limit is 200 MB per PDF\./)
    expect(why).not.toMatch(/claude\.ai|artifact/)
  })

  it('a converted PDF over the limit is refused with the platform’s limit', async () => {
    const bigPdf = new Uint8Array(WEB_FILE_LIMITS.pdfBytes + 10)
    const { statuses, run } = await setup({ convert: async () => ({ pdf: bigPdf, pageCount: 1, visualPages: [] }) })
    expect(await run([pptxFile()])).toHaveLength(0)
    expect((statuses.at(-1)?.[1] as { reason: string }).reason).toMatch(/^Converted, it is 20\.0 MB; the limit is 20 MB per PDF \(claude\.ai’s storage limit\)\. Split the file/)
  })

  it('rejects unsupported, legacy, oversized and empty files, and carries on', async () => {
    const { statuses, run } = await setup()
    const big = new File(['%PDF-1.4'], 'big.pdf', { type: 'application/pdf' })
    Object.defineProperty(big, 'size', { value: WEB_FILE_LIMITS.pdfBytes + 1 })
    const bigDeck = pptxFile()
    Object.defineProperty(bigDeck, 'size', { value: WEB_FILE_LIMITS.convertBytes + 1 })
    const legacy = new File([new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])], 'old.ppt')
    const added = await run([big, new File(['x,y'], 'data.xlsx'), legacy, new File([], 'empty.pdf'), bigDeck, pdfFile()])
    expect(added).toHaveLength(1)
    const rejected = statuses.filter(([, s]) => s.state === 'rejected') as Array<[number, { state: 'rejected'; reason: string }]>
    expect(rejected.map(([i]) => i)).toEqual([0, 1, 2, 3, 4])
    expect(rejected[0][1].reason).toMatch(/the limit is 20 MB per PDF \(claude\.ai’s storage limit\)/)
    expect(rejected[1][1].reason).toMatch(/\.xlsx files aren’t supported yet/)
    expect(rejected[2][1].reason).toMatch(/save as \.pptx \/ \.docx/)
    expect(rejected[4][1].reason).toMatch(/limited to 60 MB/)
  })

  it('reports a failed conversion in plain words', async () => {
    const { statuses, run } = await setup({
      convert: async () => {
        throw Object.assign(new Error('Converted, it is 31.0 MB, over the 20 MB limit.'), { code: 'convert_failed' })
      },
    })
    expect(await run([pptxFile()])).toEqual([])
    expect(statuses.at(-1)?.[1]).toEqual({ state: 'rejected', reason: 'Converted, it is 31.0 MB, over the 20 MB limit.' })
  })

  it('reports ingest failures such as a password-protected PDF', async () => {
    const { statuses, run } = await setup({
      ingest: async () => {
        throw { code: 'password', message: 'This PDF is password-protected.' }
      },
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
    await addFiles(
      { platform, repo: repo(platform.store), ingest: async () => RESULT, convert: async () => ({ pdf: tinyPdf(), pageCount: 2, visualPages: [] }) },
      'c1',
      [pdfFile()],
      (_i, s) => statuses.push(s),
    )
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
