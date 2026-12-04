// The highlights and notes of one saved document (F-15), kept in memory and written
// to the store on every change.
import { useCallback, useEffect, useState } from 'react'
import { useApp } from '../lib/appContext.ts'
import { timeId, type HighlightColor, type Note } from '../lib/model.ts'

export interface Notes {
  notes: Note[]
  loading: boolean
  error: string | null
  add(page: number, quote: string, rects: Note['rects'], color?: HighlightColor): Note | null
  update(n: Note, patch: Partial<Pick<Note, 'note' | 'color'>>): void
  remove(n: Note): void
}

export function useNotes(docId: string | null): Notes {
  const { repo } = useApp()
  const [notes, setNotes] = useState<Note[]>([])
  const [loading, setLoading] = useState(!!docId)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!docId) return
    let alive = true
    repo.listNotes(docId).then(
      (ns) => {
        if (!alive) return
        setNotes(ns)
        setLoading(false)
      },
      () => {
        if (!alive) return
        setError('Notes could not be loaded.')
        setLoading(false)
      },
    )
    return () => {
      alive = false
    }
  }, [docId, repo])

  const save = useCallback(
    (n: Note) => {
      repo.saveNote(n).then(
        () => setError(null),
        () => setError('A note could not be saved. It stays here until the page reloads.'),
      )
    },
    [repo],
  )

  const add = useCallback(
    (page: number, quote: string, rects: Note['rects'], color: HighlightColor = 'yellow') => {
      if (!docId) return null
      const at = Date.now()
      const n: Note = { id: timeId(at), docId, page, quote: quote.trim().slice(0, 4000), note: '', color, rects, createdAt: at, updatedAt: at }
      setNotes((ns) => [...ns, n])
      save(n)
      return n
    },
    [docId, save],
  )

  const update = useCallback(
    (n: Note, patch: Partial<Pick<Note, 'note' | 'color'>>) => {
      const next = { ...n, ...patch, updatedAt: Date.now() }
      setNotes((ns) => ns.map((x) => (x.id === n.id ? next : x)))
      save(next)
    },
    [save],
  )

  const remove = useCallback(
    (n: Note) => {
      setNotes((ns) => ns.filter((x) => x.id !== n.id))
      repo.deleteNote(n).catch(() => setError('A note could not be deleted.'))
    },
    [repo],
  )

  return { notes, loading, error, add, update, remove }
}
