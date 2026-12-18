import { describe, expect, it } from 'vitest'
import { makeTinyPdf } from './tinyPdf.ts'

const text = (b: Uint8Array) => new TextDecoder().decode(b)

describe('makeTinyPdf', () => {
  const pdf = text(
    makeTinyPdf({
      pages: [{ lines: ['Hello (world)', 'Line 2'] }, { lines: ['Two'] }],
      outline: [
        { title: 'Intro', page: 1 },
        { title: 'Next', page: 2 },
      ],
    }),
  )

  it('has a header, trailer and every object', () => {
    expect(pdf.startsWith('%PDF-1.4\n')).toBe(true)
    expect(pdf.trimEnd().endsWith('%%EOF')).toBe(true)
    expect(pdf).toContain('/Count 2')
    expect(pdf).toContain('(Hello \\(world\\)) Tj')
    expect(pdf).toContain('/Title (Intro)')
  })

  it('has xref offsets that point at each object', () => {
    const start = Number(/startxref\n(\d+)/.exec(pdf)![1])
    expect(pdf.slice(start, start + 4)).toBe('xref')
    const [, countStr] = /xref\n0 (\d+)\n/.exec(pdf)!
    const entries = pdf.slice(start).split('\n').slice(3, 2 + Number(countStr))
    entries.forEach((e, i) => {
      const off = Number(e.slice(0, 10))
      expect(pdf.slice(off).startsWith(`${i + 1} 0 obj`)).toBe(true)
    })
  })

  it('declares stream lengths that match', () => {
    for (const m of pdf.matchAll(/<< \/Length (\d+) >>\nstream\n([\s\S]*?)\nendstream/g)) {
      expect(m[2].length).toBe(Number(m[1]))
    }
  })

  it('refuses non-ASCII text', () => {
    expect(() => makeTinyPdf({ pages: [{ lines: ['שלום'] }] })).toThrow(/ASCII/)
  })
})
