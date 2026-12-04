import { describe, expect, it } from 'vitest'
import { HL_END, HL_START, makeSnippet, PageIndex, tokenize } from './index.ts'

const mark = (s: string) => s.replaceAll(HL_START, '[').replaceAll(HL_END, ']')

describe('PageIndex', () => {
  const idx = new PageIndex()
  idx.add(1, 'Round-robin scheduling gives each process a quantum.')
  idx.add(2, 'The scheduler picks the next process. Quantum size matters; quantum quantum.')
  idx.add(3, 'Deadlock needs four conditions.')
  idx.add(4, 'תזמון תהליכים במערכת הפעלה')

  it('requires every word, the last as a prefix, listed in page order', () => {
    expect(idx.search('quantum').map((h) => h.page)).toEqual([1, 2])
    expect(idx.search('process quant').map((h) => h.page)).toEqual([1, 2])
    expect(idx.search('sched').map((h) => h.page)).toEqual([1, 2])
    expect(idx.search('deadlock quantum')).toEqual([])
    expect(idx.search('   ')).toEqual([])
  })

  it('is case- and accent-insensitive and handles Hebrew', () => {
    expect(idx.search('ROUND robin').map((h) => h.page)).toEqual([1])
    expect(idx.search('תהליך').map((h) => h.page)).toEqual([4])
  })

  it('returns snippets with hits marked', () => {
    const [hit] = idx.search('deadlock')
    expect(mark(hit.snippet)).toBe('[Deadlock] needs four conditions.')
  })
})

describe('tokenize and makeSnippet', () => {
  it('splits on non-letters and strips Hebrew points', () => {
    expect(tokenize('Big-O, n² & שָׁלוֹם')).toEqual(['big', 'o', 'n2', 'שלומ'])
  })

  it('trims long text around the first hit', () => {
    const text = `${'alpha '.repeat(40)}needle ${'omega '.repeat(40)}`
    const s = mark(makeSnippet(text, ['needle'], 30))
    expect(s.startsWith('…')).toBe(true)
    expect(s.endsWith('…')).toBe(true)
    expect(s).toContain('[needle]')
    expect(s.length).toBeLessThan(90)
  })

  it('falls back to the start of the page without a hit', () => {
    expect(makeSnippet('short text', ['zzz'])).toBe('short text')
  })
})
