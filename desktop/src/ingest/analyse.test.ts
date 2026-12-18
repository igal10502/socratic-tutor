// Outline heuristic tests, mirroring backend/tests/test_ingest.py's cases for
// _page_title and build_outline.
import { describe, expect, it } from 'vitest'
import { buildOutline, guessKind, guessKindFromName, isVisualHeavy, pageTitle, type TextLine } from './analyse.ts'

const H = 600 // page height
const line = (text: string, size: number, y: number): TextLine => ({ text, size, y })
const body = (from: number, n: number, size = 12): TextLine[] =>
  Array.from({ length: n }, (_, i) => line(`Body text line number ${i} with enough words`, size, from + i * 18))

describe('pageTitle', () => {
  it('finds a large heading above body text', () => {
    expect(pageTitle([line('Round-Robin Scheduling', 28, 40), ...body(120, 10)], H)).toBe('Round-Robin Scheduling')
  })

  it('joins a wrapped heading of the same size', () => {
    expect(pageTitle([line('A very long slide title that', 28, 40), line('wraps to a second line', 28, 72), ...body(160, 6)], H)).toBe(
      'A very long slide title that wraps to a second line',
    )
  })

  it('stops at a separate block of big text', () => {
    expect(pageTitle([line('Title', 28, 20), line('Far below', 28, 200), ...body(300, 6)], H)).toBe('Title')
  })

  it('ignores headings in the bottom 60% of the page', () => {
    expect(pageTitle([...body(20, 5), line('Late heading', 28, 400)], H)).toBeNull()
  })

  it('needs the heading to be at least 15% larger than body text', () => {
    expect(pageTitle([line('Not really bigger', 13, 40), ...body(120, 10, 12)], H)).toBeNull()
  })

  it('rejects many same-size lines (body text or a table)', () => {
    expect(pageTitle(body(20, 6), H)).toBeNull()
  })

  it('accepts a lone big line on an otherwise empty page', () => {
    expect(pageTitle([line('Questions?', 40, 100)], H)).toBe('Questions?')
  })

  it('rejects a page number posing as a heading', () => {
    expect(pageTitle([line('12 / 40', 28, 40), ...body(120, 5)], H)).toBeNull()
  })

  it('caps the length', () => {
    expect(pageTitle([line('x'.repeat(300), 28, 40), ...body(120, 5)], H)?.length).toBe(120)
  })
})

describe('buildOutline', () => {
  it('prefers bookmarks', () => {
    const out = buildOutline(
      [
        { level: 1, title: ' Intro ', page: 1 },
        { level: 2, title: 'Detail', page: 3 },
        { level: 1, title: 'Broken', page: null },
        { level: 1, title: '  ', page: 2 },
      ],
      [{ number: 1, title: 'Ignored' }],
    )
    expect(out).toEqual([
      { level: 1, title: 'Intro', page: 1, source: 'toc' },
      { level: 2, title: 'Detail', page: 3, source: 'toc' },
    ])
  })

  it('falls back to page headings, merging repeats across pages', () => {
    const out = buildOutline([], [
      { number: 1, title: 'Scheduling' },
      { number: 2, title: 'Scheduling' },
      { number: 3, title: null },
      { number: 4, title: 'Scheduling' },
      { number: 5, title: 'Deadlock' },
    ])
    expect(out.map((o) => [o.title, o.page, o.source])).toEqual([
      ['Scheduling', 1, 'heading'],
      ['Deadlock', 5, 'heading'],
    ])
  })
})

describe('visual-heavy and kind', () => {
  const base = { width: 100, height: 100, imageArea: 0, drawingCount: 0, text: 'x'.repeat(400) }
  it('flags little text, big images or many drawings', () => {
    expect(isVisualHeavy(base)).toBe(false)
    expect(isVisualHeavy({ ...base, text: 'short' })).toBe(true)
    expect(isVisualHeavy({ ...base, imageArea: 2000 })).toBe(true)
    expect(isVisualHeavy({ ...base, drawingCount: 25 })).toBe(true)
  })

  it('guesses the kind from the name, then from page shape', () => {
    expect(guessKindFromName('OS_lab3.pdf')).toBe('lab')
    expect(guessKindFromName('hw2-solutions.pdf')).toBe('lab')
    expect(guessKindFromName('syllabus.pdf')).toBeNull()
    expect(guessKindFromName('Midterm 2025.pdf')).toBe('exam')
    expect(guessKind('lecture.pdf', [{ width: 800, height: 600 }])).toBe('slides')
    expect(guessKind('chapter.pdf', [{ width: 600, height: 800 }])).toBe('textbook')
  })
})
