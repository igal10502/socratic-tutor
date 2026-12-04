import { describe, expect, it } from 'vitest'
import { isTextless } from '../pdf/render.ts'
import { getIndex, primeIndex, rememberedPageText, rememberPageText } from './docIndex.ts'

describe('scanned pages (F-22)', () => {
  it('treats a page with almost no text layer as a scan', () => {
    expect(isTextless('')).toBe(true)
    expect(isTextless('  12 \n ')).toBe(true)
    expect(isTextless('Round robin gives each process a quantum')).toBe(false)
  })

  it('indexes text read from a scan, before or after the index is built', async () => {
    rememberPageText('doc-a', 2, 'Round robin quantum (read from a scan)')
    primeIndex('doc-a', [
      { number: 1, text: 'Process states and transitions' },
      { number: 2, text: '' },
    ])
    const idx = await getIndex('doc-a', new ArrayBuffer(0), 'a.pdf')
    expect(idx.search('quantum').map((h) => h.page)).toEqual([2])

    primeIndex('doc-b', [{ number: 1, text: '' }])
    rememberPageText('doc-b', 1, 'תזמון סבב')
    await new Promise((r) => setTimeout(r, 0))
    expect((await getIndex('doc-b', new ArrayBuffer(0), 'b.pdf')).search('סבב').map((h) => h.page)).toEqual([1])
    expect(rememberedPageText('doc-b', 1)).toBe('תזמון סבב')
    // A page with its own text keeps it.
    rememberPageText('doc-a', 1, 'ignored')
    await new Promise((r) => setTimeout(r, 0))
    expect(idx.search('ignored')).toEqual([])
  })
})
