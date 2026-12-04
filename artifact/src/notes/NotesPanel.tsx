// The Notes tab (F-15): every highlight and note in this document, searchable, in
// page order, editable, and exportable as Markdown.
import { useEffect, useRef, useState } from 'react'
import { CopyBox } from '../components/CopyBox.tsx'
import { button, input } from '../components/Layout.tsx'
import { useConfirm } from '../components/useConfirm.tsx'
import { HIGHLIGHT_COLORS, type Note } from '../lib/model.ts'
import { filterNotes, HIGHLIGHT_BG, notesMarkdown } from '../lib/notes.ts'
import type { Notes } from './useNotes.ts'

interface Props {
  notes: Notes
  docName: string
  page: number
  onGo: (page: number) => void
  /** Note to scroll to and focus (from the selection bar or a marker). */
  focusId: string | null
}

function NoteText({ n, onSave, autoFocus }: { n: Note; onSave: (text: string) => void; autoFocus: boolean }) {
  const [draft, setDraft] = useState(n.note)
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (autoFocus) ref.current?.focus()
  }, [autoFocus])
  // Saved shortly after typing stops, so a reload right after typing keeps it.
  const saveRef = useRef(onSave)
  useEffect(() => {
    saveRef.current = onSave
  }, [onSave])
  useEffect(() => {
    if (draft === n.note) return
    const t = setTimeout(() => saveRef.current(draft), 500)
    return () => clearTimeout(t)
  }, [draft, n.note])
  return (
    <textarea
      ref={ref}
      className={`${input} min-h-14 w-full resize-y text-sm`}
      placeholder="Your note…"
      aria-label={`Note on page ${n.page}`}
      dir="auto"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => draft !== n.note && onSave(draft)}
    />
  )
}

export function NotesPanel({ notes, docName, page, onGo, focusId }: Props) {
  const [query, setQuery] = useState('')
  const [exporting, setExporting] = useState(false)
  const [dialog, confirm] = useConfirm()
  const shown = filterNotes(notes.notes, query)
  const listRef = useRef<HTMLOListElement>(null)
  useEffect(() => {
    if (!focusId) return
    listRef.current?.querySelector(`[data-note="${focusId}"]`)?.scrollIntoView?.({ block: 'nearest' })
  }, [focusId])

  return (
    <div className="flex flex-col gap-3 p-3 text-sm">
      {dialog}
      <input className={input} type="search" placeholder="Search your notes…" aria-label="Search notes" dir="auto" value={query} onChange={(e) => setQuery(e.target.value)} />
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} onClick={() => notes.add(page, '', [])}>
          Add a note to page {page}
        </button>
        <button type="button" className={button} onClick={() => setExporting((x) => !x)} aria-expanded={exporting}>
          Export
        </button>
      </div>
      {exporting && <CopyBox text={notesMarkdown(docName, notes.notes)} label="Copy as Markdown" rows={10} onClose={() => setExporting(false)} />}
      {notes.error && <p className="text-xs text-red-600">{notes.error}</p>}
      {notes.loading && <p className="text-slate-500">Loading notes…</p>}
      {!notes.loading && notes.notes.length === 0 && (
        <p className="text-slate-500">Select text on the page to highlight it or add a note. Notes are saved with this document.</p>
      )}
      {notes.notes.length > 0 && shown.length === 0 && <p className="text-slate-500">No notes match.</p>}
      <ol ref={listRef} className="flex flex-col gap-2">
        {shown.map((n) => (
          <li
            key={n.id}
            data-note={n.id}
            className={`flex flex-col gap-1.5 rounded-md border p-2 ${n.id === focusId ? 'border-indigo-400' : 'border-slate-200 dark:border-slate-800'}`}
          >
            <div className="flex items-center gap-2 text-xs">
              <button type="button" className="font-medium text-indigo-600 hover:underline dark:text-indigo-400" onClick={() => onGo(n.page)}>
                p. {n.page}
              </button>
              {n.rects.length > 0 && (
                <span className="flex gap-1" role="radiogroup" aria-label="Highlight colour">
                  {HIGHLIGHT_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      role="radio"
                      aria-checked={n.color === c}
                      aria-label={c}
                      className={`h-3.5 w-3.5 rounded-full border ${n.color === c ? 'border-slate-700 dark:border-slate-200' : 'border-transparent'}`}
                      style={{ background: HIGHLIGHT_BG[c] }}
                      onClick={() => notes.update(n, { color: c })}
                    />
                  ))}
                </span>
              )}
              <button
                type="button"
                className="ms-auto text-slate-500 hover:text-red-600"
                aria-label={`Delete note on page ${n.page}`}
                onClick={async () => {
                  const ok = await confirm({ title: 'Delete this note?', body: 'The highlight and its note are removed. This can’t be undone.', confirmLabel: 'Delete', danger: true })
                  if (ok) notes.remove(n)
                }}
              >
                Delete
              </button>
            </div>
            {n.quote && (
              <blockquote className="line-clamp-4 border-s-2 ps-2 text-slate-700 dark:text-slate-300" style={{ borderColor: HIGHLIGHT_BG[n.color] }} dir="auto">
                {n.quote}
              </blockquote>
            )}
            <NoteText n={n} autoFocus={n.id === focusId} onSave={(text) => notes.update(n, { note: text })} />
          </li>
        ))}
      </ol>
    </div>
  )
}
