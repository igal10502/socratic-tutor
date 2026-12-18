// @vitest-environment node
// The converted-PDF text layer must come back out of pdf.js: search, selection, the
// outline heuristic and the tutor's page text all depend on it.
import { readFileSync } from 'node:fs'
import 'pdfjs-dist/build/pdf.worker.min.mjs'
import { getDocument } from 'pdfjs-dist'
import { afterEach, describe, expect, it } from 'vitest'
import { ingestDocument } from '../ingest/extract.ts'
import { buildPdf, scriptSegments, type Fonts, type PageImage } from './pdfBuilder.ts'

const fonts: Fonts = {
  latin: new Uint8Array(readFileSync('node_modules/@expo-google-fonts/noto-sans/400Regular/NotoSans_400Regular.ttf')),
  hebrew: new Uint8Array(readFileSync('node_modules/@expo-google-fonts/noto-sans-hebrew/400Regular/NotoSansHebrew_400Regular.ttf')),
}
// A 1×1 white PNG.
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC'), (c) => c.charCodeAt(0))

const slide = (runs: PageImage['runs']): PageImage => ({ image: PNG, format: 'png', widthPt: 720, heightPt: 405, runs })
const body = (y: number, text: string) => ({ text, x: 40, y, w: 600, h: 20 })

const tasks: Array<ReturnType<typeof getDocument>> = []
afterEach(async () => {
  await Promise.all(tasks.splice(0).map((t) => t.destroy()))
})

async function open(pages: PageImage[]) {
  const bytes = await buildPdf(pages, fonts, 'Test deck')
  const task = getDocument({ data: bytes })
  tasks.push(task)
  return task.promise
}

describe('buildPdf', () => {
  it('keeps the text extractable and the heading sizes usable by the outline heuristic', async () => {
    const doc = await open([
      slide([{ text: 'Round Robin Scheduling', x: 40, y: 30, w: 600, h: 50 }, ...Array.from({ length: 8 }, (_, i) => body(110 + i * 26, `Each process runs for one quantum, line ${i}`))]),
      slide([{ text: 'Deadlock', x: 40, y: 30, w: 300, h: 50 }, ...Array.from({ length: 8 }, (_, i) => body(110 + i * 26, `Four conditions must hold at once, line ${i}`))]),
    ])
    expect(doc.numPages).toBe(2)
    const r = await ingestDocument(doc, 'deck.pptx', 'full')
    expect(r.pages[0].text).toContain('Each process runs for one quantum, line 0')
    expect(r.outline.map((o) => [o.title, o.page])).toEqual([
      ['Round Robin Scheduling', 1],
      ['Deadlock', 2],
    ])
  })

  it('extracts Hebrew in reading order, mixed with English', async () => {
    const doc = await open([slide([{ text: 'תזמון תהליכים with Round Robin', x: 40, y: 40, w: 600, h: 30 }])])
    const r = await ingestDocument(doc, 'he.pptx', 'text')
    const text = r.pages[0].text.replace(/\s+/g, ' ')
    expect(text).toContain('תזמון תהליכים')
    expect(text).toContain('Round Robin')
  })

  it('makes image-only pages when there is no text', async () => {
    const doc = await open([slide([])])
    const page = await doc.getPage(1)
    const vp = page.getViewport({ scale: 1 })
    expect([vp.width, vp.height]).toEqual([720, 405])
    expect((await page.getTextContent()).items).toHaveLength(0)
  })

  it('splits text into Hebrew and non-Hebrew runs', () => {
    expect(scriptSegments('abc שלום עולם def')).toEqual([
      { text: 'abc ', hebrew: false },
      { text: 'שלום עולם ', hebrew: true },
      { text: 'def', hebrew: false },
    ])
  })
})
