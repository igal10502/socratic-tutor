import { describe, expect, it } from 'vitest'
import { readNote, repo, type Note } from './model.ts'
import { filterNotes, notesMarkdown } from './notes.ts'
import { createDevPlatform } from '../platform/devPlatform.ts'
import { memoryKV } from '../platform/kv.ts'

const note = (over: Partial<Note>): Note => ({
  id: 'n',
  docId: 'd1',
  page: 1,
  quote: '',
  note: '',
  color: 'yellow',
  rects: [],
  createdAt: 1,
  updatedAt: 1,
  ...over,
})

const notes = [
  note({ id: 'a', page: 5, quote: 'Round robin gives each process a quantum', note: 'exam favourite', createdAt: 3 }),
  note({ id: 'b', page: 2, quote: 'תהליך במצב המתנה', note: '', createdAt: 2 }),
  note({ id: 'c', page: 5, quote: '', note: 'Ask about q = 4 ms', createdAt: 1 }),
]

describe('highlights and notes (F-15)', () => {
  it('searches quotes and notes, in page order, with Hebrew folding', () => {
    expect(filterNotes(notes, '').map((n) => n.id)).toEqual(['b', 'c', 'a'])
    expect(filterNotes(notes, 'QUANTUM exam').map((n) => n.id)).toEqual(['a'])
    expect(filterNotes(notes, 'מצב').map((n) => n.id)).toEqual(['b'])
    expect(filterNotes(notes, 'nothing here')).toEqual([])
  })

  it('exports Markdown grouped by page', () => {
    expect(notesMarkdown('Lecture 5.pdf', notes)).toBe(
      [
        '# Notes: Lecture 5.pdf',
        '',
        '## Page 2',
        '',
        '> תהליך במצב המתנה',
        '',
        '## Page 5',
        '',
        'Ask about q = 4 ms',
        '',
        '> Round robin gives each process a quantum',
        '',
        'exam favourite',
        '',
      ].join('\n'),
    )
    expect(notesMarkdown('x.pdf', [])).toContain('No highlights or notes yet')
  })

  it('stores notes per document and reads bad fields safely', async () => {
    const r = repo((await createDevPlatform({ storeKV: memoryKV(), fileKV: memoryKV(), latencyMs: 0 })).store)
    await r.saveNote(notes[0])
    await r.saveNote({ ...notes[1], docId: 'd2' })
    expect((await r.listNotes('d1')).map((n) => n.quote)).toEqual([notes[0].quote])
    expect(await r.listNoteKeys('d2')).toEqual(['note_d2_b'])
    await r.deleteNote(notes[0])
    expect(await r.listNotes('d1')).toEqual([])
    expect(readNote('x', { page: -3, color: 'red', rects: [[0.1, 2, -1, 0.5], 'junk'] })).toMatchObject({
      page: 1,
      color: 'yellow',
      rects: [[0.1, 1, 0, 0.5]],
    })
  })
})
