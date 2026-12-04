// @vitest-environment node
// End-to-end ingest on PDFs generated in code, through real pdf.js (in-thread, as
// the ingest worker runs it).
import 'pdfjs-dist/build/pdf.worker.min.mjs'
import { getDocument } from 'pdfjs-dist'
import { describe, expect, it } from 'vitest'
import { makeTinyPdf, type TinyPdfOptions } from '../pdf/tinyPdf.ts'
import { countSegments, ingestDocument } from './extract.ts'

async function ingest(opts: TinyPdfOptions, filename = 'lecture.pdf', mode: 'full' | 'text' = 'full') {
  const task = getDocument({ data: makeTinyPdf(opts) })
  try {
    return await ingestDocument(await task.promise, filename, mode)
  } finally {
    await task.destroy()
  }
}

const bodyLines = (n: number) => Array.from({ length: n }, (_, i) => ({ text: `Body line ${i} about scheduling queues and processes`, size: 12 }))

describe('ingestDocument', () => {
  it('builds the outline from bookmarks when there are any', async () => {
    const r = await ingest({
      pages: [{ lines: ['One'] }, { lines: ['Two'] }, { lines: ['Three'] }],
      outline: [
        { title: 'Intro', page: 1 },
        { title: 'Later', page: 3 },
      ],
    })
    expect(r.pageCount).toBe(3)
    expect(r.outline).toEqual([
      { level: 1, title: 'Intro', page: 1, source: 'toc' },
      { level: 1, title: 'Later', page: 3, source: 'toc' },
    ])
  })

  it('falls back to large-font headings, one entry per new heading', async () => {
    const r = await ingest({
      pages: [
        { lines: [{ text: 'Process States', size: 30 }, ...bodyLines(8)] },
        { lines: [{ text: 'Process States', size: 30 }, ...bodyLines(8)] },
        { lines: bodyLines(8) },
        { lines: [{ text: 'Round Robin', size: 30 }, ...bodyLines(8)] },
      ],
    })
    expect(r.outline.map((o) => [o.title, o.page, o.source])).toEqual([
      ['Process States', 1, 'heading'],
      ['Round Robin', 4, 'heading'],
    ])
    expect(r.pages[0].text).toContain('Body line 0 about scheduling')
  })

  it('flags visual-heavy pages: little text or many vector drawings', async () => {
    const many = { lines: bodyLines(12) }
    const r = await ingest({ pages: [many, { lines: ['Figure'] }, { ...many, rects: 12 }] })
    expect(r.pages[0].text.trim().length).toBeGreaterThan(300)
    expect(r.visualPages).toEqual([2, 3])
    expect(r.pages[2].drawingCount).toBeGreaterThanOrEqual(25)
  })

  it('guesses slides from landscape pages', async () => {
    expect((await ingest({ pages: [{ lines: ['a'], landscape: true }] })).kind).toBe('slides')
    expect((await ingest({ pages: [{ lines: ['a'] }] }, 'hw1.pdf')).kind).toBe('lab')
  })

  it('text mode extracts text only', async () => {
    const r = await ingest({ pages: [{ lines: ['Hello search'], rects: 30 }], outline: [{ title: 'X', page: 1 }] }, 'a.pdf', 'text')
    expect(r.pages[0].text).toContain('Hello search')
    expect(r.outline).toEqual([])
    expect(r.visualPages).toEqual([])
  })
})

describe('countSegments', () => {
  it('counts lines and curves, not moves or closes', () => {
    expect(countSegments([0, 1, 1, 1, 2, 2, 1, 3, 3, 4])).toBe(2)
    expect(countSegments([2, 0, 0, 1, 1, 2, 2, 3, 3, 4])).toBe(2) // curveTo then lineTo
    expect(countSegments(null)).toBe(0)
    expect(countSegments([9, 1, 2])).toBe(0)
  })
})
