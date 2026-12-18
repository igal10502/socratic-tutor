// "Search this course" (F-25): words across every document (free, instant once the
// documents are indexed), or by meaning: the word-matched candidate pages are
// ranked by one Claude call, with a reason for each.
import { useRef, useState, type FormEvent } from 'react'
import { useApp } from '../lib/appContext.ts'
import type { Course, Skill, StudyDoc } from '../lib/model.ts'
import { routeHash } from '../lib/router.ts'
import type { PlatformError } from '../platform/types.ts'
import { loadCourseIndexes } from '../search/courseIndexes.ts'
import { gatherCandidates, pageExcerpt, wordSearch, type Candidate, type DocIndex } from '../search/courseSearch.ts'
import { meaningSearchCall, validateMeaning } from '../tutor/calls.ts'
import { ctxFor } from '../tutor/material.ts'
import { failure, type Failure } from '../tutor/useStudy.ts'
import { button, input, primaryButton } from './Layout.tsx'
import { Snippet } from './Snippet.tsx'

interface Props {
  course: Course
  docs: StudyDoc[]
  skills: Skill[]
}

type Results = { mode: 'words'; hits: Candidate[] } | { mode: 'meaning'; hits: Array<Candidate & { reason: string }>; note: string | null }

export function CourseSearch({ course, docs, skills }: Props) {
  const { platform, repo, tutor } = useApp()
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<string | null>(null)
  const [results, setResults] = useState<Results | null>(null)
  const [error, setError] = useState<Failure | null>(null)
  const [failed, setFailed] = useState<string[]>([])
  const indexes = useRef<{ key: string; value: DocIndex[] } | null>(null)
  const ctl = useRef<AbortController | null>(null)
  const canMean = platform.capabilities.sample.available

  const getIndexes = async (): Promise<DocIndex[]> => {
    const key = docs.map((d) => `${d.id}:${d.assetId}`).join('|')
    if (indexes.current?.key === key) return indexes.current.value
    const r = await loadCourseIndexes({ platform, repo }, docs, (done, total) => setStatus(`Indexing documents: ${done} of ${total}…`))
    setFailed(r.failed)
    indexes.current = { key, value: r.indexes }
    return r.indexes
  }

  const run = async (mode: 'words' | 'meaning') => {
    const q = query.trim()
    if (!q) return
    ctl.current?.abort()
    const c = new AbortController()
    ctl.current = c
    setError(null)
    setResults(null)
    try {
      setStatus('Indexing documents…')
      const idx = await getIndexes()
      if (mode === 'words') {
        setResults({ mode, hits: wordSearch(idx, q) })
        return
      }
      const candidates = gatherCandidates(idx, q)
      if (candidates.length === 0) {
        setResults({ mode, hits: [], note: 'No page shares a word with this search. Try other words, or the names used in the slides.' })
        return
      }
      setStatus(`Reading ${candidates.length} candidate pages…`)
      const raw = await tutor.runJson(
        meaningSearchCall(
          ctxFor(course, skills),
          q,
          candidates.map((k) => ({ id: k.id, docName: k.docName, page: k.page, text: pageExcerpt(idx.find((d) => d.docId === k.docId)!.index, k.page) })),
        ),
        { signal: c.signal },
      )
      const reply = validateMeaning(raw, new Set(candidates.map((k) => k.id)))
      if (!reply) throw { code: 'invalid_json', message: 'search reply had the wrong shape' } satisfies PlatformError
      setResults({
        mode,
        hits: reply.results.map((r) => ({ ...candidates.find((k) => k.id === r.id)!, reason: r.reason })),
        note: reply.note,
      })
    } catch (e) {
      const f = failure(e)
      if (f.action !== 'idle') setError(f)
    } finally {
      if (ctl.current === c) setStatus(null)
    }
  }

  if (docs.length === 0) return null
  return (
    <section aria-label="Search this course" className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
      <h2 className="mb-2 font-semibold">Search this course</h2>
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e: FormEvent) => {
          e.preventDefault()
          void run('words')
        }}
      >
        <input
          className={`${input} min-w-0 flex-1 basis-60`}
          type="search"
          placeholder="Words, or a question like “what happens when a process waits for I/O?”"
          aria-label="Search this course"
          dir="auto"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button type="submit" className={button} disabled={!query.trim() || !!status}>
          Search words
        </button>
        {canMean && (
          <button
            type="button"
            className={primaryButton}
            disabled={!query.trim() || !!status}
            title="Finds pages that match what you mean, not just the words (one Claude call)"
            onClick={() => void run('meaning')}
          >
            Search by meaning
          </button>
        )}
      </form>
      {status && (
        <p className="mt-3 flex items-center gap-3 text-sm text-slate-500" role="status">
          <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-indigo-500" />
          <span className="flex-1">{status}</span>
          <button type="button" className={button} onClick={() => ctl.current?.abort()}>
            Stop
          </button>
        </p>
      )}
      {error && (
        <p role="alert" className="mt-3 text-sm text-red-600">
          {error.message}
        </p>
      )}
      {failed.length > 0 && <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">Not searched (could not be opened): {failed.join(', ')}</p>}
      {results && (
        <div className="mt-3 flex flex-col gap-2 text-sm">
          <p className="text-xs text-slate-500">
            {results.mode === 'words'
              ? `${results.hits.length} ${results.hits.length === 1 ? 'page has' : 'pages have'} every word.`
              : results.hits.length
                ? 'Best matches by meaning, best first.'
                : 'Nothing in the course matches this.'}
          </p>
          {results.mode === 'meaning' && results.note && (
            <p className="text-slate-600 dark:text-slate-300" dir="auto">
              {results.note}
            </p>
          )}
          <ol className="flex flex-col divide-y divide-slate-200 dark:divide-slate-800">
            {results.hits.map((h) => (
              <li key={h.id} className="py-2">
                <a className="font-medium text-indigo-600 hover:underline dark:text-indigo-400" href={routeHash({ name: 'doc', id: h.docId, page: h.page })} dir="auto">
                  {h.docName} · p. {h.page}
                </a>
                {'reason' in h && h.reason && (
                  <p className="text-slate-700 dark:text-slate-200" dir="auto">
                    {h.reason}
                  </p>
                )}
                {h.snippet && (
                  <p className="text-xs text-slate-500">
                    <Snippet text={h.snippet} />
                  </p>
                )}
              </li>
            ))}
          </ol>
        </div>
      )}
    </section>
  )
}
