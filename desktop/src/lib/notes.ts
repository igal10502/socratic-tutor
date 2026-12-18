// Highlights and notes (F-15): searching them and exporting them as Markdown.
// Pure; the reader keeps the records and the store saves them.
import { normalise as fold } from '../search/index.ts'
import type { HighlightColor, Note } from './model.ts'

/** Highlight fills: translucent, drawn with mix-blend-multiply over the page. */
export const HIGHLIGHT_BG: Record<HighlightColor, string> = {
  yellow: 'rgb(250 204 21 / 0.38)',
  green: 'rgb(74 222 128 / 0.35)',
  blue: 'rgb(96 165 250 / 0.35)',
  pink: 'rgb(244 114 182 / 0.35)',
}

/** Page order, then oldest first. */
export const byPage = (a: Note, b: Note) => a.page - b.page || a.createdAt - b.createdAt

/** Notes whose quote or note contains every word of the query. */
export function filterNotes(notes: Note[], query: string): Note[] {
  const words = fold(query).split(/\s+/).filter(Boolean)
  const sorted = [...notes].sort(byPage)
  if (!words.length) return sorted
  return sorted.filter((n) => {
    const hay = fold(`${n.quote}\n${n.note}`)
    return words.every((w) => hay.includes(w))
  })
}

/** All notes of a document as Markdown, grouped by page. */
export function notesMarkdown(docName: string, notes: Note[]): string {
  const out = [`# Notes: ${docName}`, '']
  let page = 0
  for (const n of [...notes].sort(byPage)) {
    if (n.page !== page) {
      page = n.page
      out.push(`## Page ${page}`, '')
    }
    if (n.quote.trim()) out.push(...n.quote.trim().split('\n').map((l) => `> ${l}`), '')
    if (n.note.trim()) out.push(n.note.trim(), '')
    if (!n.quote.trim() && !n.note.trim()) out.push('_(empty note)_', '')
  }
  if (notes.length === 0) out.push('_No highlights or notes yet._', '')
  return out.join('\n').trimEnd() + '\n'
}
