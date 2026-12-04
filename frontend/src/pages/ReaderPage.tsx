import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams, useSearchParams } from 'react-router'
import { Crumb, Page, TopBar, button, input } from '../components/Layout'
import { Snippet } from '../components/Snippet'
import {
  api,
  assetUrl,
  type Course,
  type OutlineItem,
  type PageSummary,
  type SearchHit,
  type StudyDocument,
} from '../lib/api'
import { clamp } from '../lib/format'
import { activeOutlineIndex, readPref, stepZoom, writePref } from '../lib/reader'

const PdfCanvas = lazy(() => import('../components/PdfCanvas'))

const SAVE_DELAY_MS = 600
const POLL_MS = 1500
type Tab = 'outline' | 'pages' | 'search'
type View = 'pdf' | 'image'

function useElementWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [width, setWidth] = useState(800)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, width] as const
}

function OutlinePanel({
  outline,
  page,
  onGo,
}: {
  outline: OutlineItem[]
  page: number
  onGo: (p: number) => void
}) {
  const active = activeOutlineIndex(outline, page)
  if (!outline.length) return <p className="p-4 text-sm text-slate-500">This PDF has no outline or headings.</p>
  return (
    <ol className="p-2 text-sm" aria-label="Outline">
      {outline.map((item, i) => (
        <li key={`${item.page}-${i}`}>
          <button
            type="button"
            onClick={() => onGo(item.page)}
            aria-current={i === active ? 'true' : undefined}
            style={{ paddingInlineStart: `${0.5 + (item.level - 1) * 0.9}rem` }}
            className={`flex w-full items-baseline gap-2 rounded px-2 py-1.5 text-start hover:bg-slate-100 dark:hover:bg-slate-800 ${
              i === active ? 'bg-indigo-50 font-medium text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300' : ''
            }`}
          >
            <span className="min-w-0 flex-1" dir="auto">
              {item.title}
            </span>
            <span className="shrink-0 text-xs text-slate-400">{item.page}</span>
          </button>
        </li>
      ))}
    </ol>
  )
}

function PagesPanel({
  pages,
  page,
  onGo,
}: {
  pages: PageSummary[]
  page: number
  onGo: (p: number) => void
}) {
  const activeRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    activeRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [page])
  return (
    <div className="grid grid-cols-2 gap-3 p-3">
      {pages.map((p) => (
        <button
          key={p.number}
          ref={p.number === page ? activeRef : undefined}
          type="button"
          onClick={() => onGo(p.number)}
          aria-label={`Page ${p.number}`}
          aria-current={p.number === page ? 'page' : undefined}
          className={`flex flex-col items-center gap-1 rounded p-1 ${
            p.number === page ? 'ring-2 ring-indigo-500' : 'hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          {p.thumbnail_url ? (
            <img
              src={assetUrl(p.thumbnail_url)}
              alt=""
              loading="lazy"
              className="w-full border border-slate-200 bg-white dark:border-slate-700"
              style={{ aspectRatio: `${p.width} / ${p.height}` }}
            />
          ) : (
            <span
              className="flex w-full items-center justify-center border border-dashed border-slate-300 text-xs text-slate-400 dark:border-slate-700"
              style={{ aspectRatio: `${p.width || 4} / ${p.height || 3}` }}
            >
              {p.error ? 'failed' : '…'}
            </span>
          )}
          <span className="text-xs text-slate-500">{p.number}</span>
        </button>
      ))}
    </div>
  )
}

function SearchPanel({
  docId,
  onGo,
  inputRef,
}: {
  docId: number
  onGo: (p: number) => void
  inputRef: React.RefObject<HTMLInputElement | null>
}) {
  const [q, setQ] = useState('')
  const [results, setResults] = useState<{ q: string; hits: SearchHit[] } | null>(null)
  const query = q.trim()
  const hits = query && results?.q === query ? results.hits : null

  useEffect(() => {
    if (!query) return
    const ctrl = new AbortController()
    const t = setTimeout(() => {
      api
        .searchDocument(docId, query, ctrl.signal)
        .then((found) => setResults({ q: query, hits: found }))
        .catch(() => {})
    }, 200)
    return () => {
      clearTimeout(t)
      ctrl.abort()
    }
  }, [query, docId])

  return (
    <div className="flex flex-col gap-2 p-3">
      <input
        ref={inputRef}
        autoFocus
        type="search"
        className={input}
        placeholder="Search this PDF…"
        aria-label="Search this PDF"
        value={q}
        dir="auto"
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && hits?.length) onGo(hits[0].page)
        }}
      />
      {hits && (
        <p className="text-xs text-slate-500">
          {hits.length} {hits.length === 1 ? 'page' : 'pages'}
        </p>
      )}
      <ul className="flex flex-col gap-1 text-sm" aria-label="Search results">
        {hits?.map((h) => (
          <li key={h.page}>
            <button
              type="button"
              onClick={() => onGo(h.page)}
              className="w-full rounded px-2 py-1.5 text-start hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <span className="mb-0.5 block text-xs font-medium text-indigo-600 dark:text-indigo-400">p. {h.page}</span>
              <Snippet text={h.snippet} />
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

export default function ReaderPage() {
  const docId = Number(useParams().docId)
  const [searchParams, setSearchParams] = useSearchParams()
  const [doc, setDoc] = useState<StudyDocument | null>(null)
  const [course, setCourse] = useState<Course | null>(null)
  const [pages, setPages] = useState<PageSummary[]>([])
  const [error, setError] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>(() => readPref('reader.tab', 'outline', ['outline', 'pages', 'search']))
  const [view, setView] = useState<View>(() => readPref('reader.view', 'pdf', ['pdf', 'image']))
  const [zoom, setZoom] = useState(1)
  const [sidebar, setSidebar] = useState(true)
  const [mainRef, mainWidth] = useElementWidth<HTMLDivElement>()
  const searchInputRef = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    const [d, p] = await Promise.all([api.getDocument(docId), api.listPages(docId)])
    setDoc(d)
    setPages(p)
    return d
  }, [docId])

  // The URL (?page=) is the source of truth, so citation links and reloads land on
  // the right page. Without one we start at the remembered last page (F-03, F-13).
  const pageCount = Math.max(doc?.page_count ?? 0, 1)
  const urlPage = Number(searchParams.get('page'))
  const page = doc && urlPage ? clamp(urlPage, 1, pageCount) : null

  useEffect(() => {
    let cancelled = false
    Promise.all([api.getDocument(docId), api.listPages(docId)])
      .then(([d, p]) => {
        if (cancelled) return
        setDoc(d)
        setPages(p)
        setSearchParams(
          (prev) => (prev.get('page') ? prev : new URLSearchParams({ page: String(d.last_page || 1) })),
          { replace: true },
        )
        api.getCourse(d.course_id).then(setCourse, () => {})
      })
      .catch((e) => setError(String(e)))
    return () => {
      cancelled = true
    }
  }, [docId, setSearchParams])

  // Keep polling while pages are still rendering.
  const processing = doc?.status === 'queued' || doc?.status === 'processing'
  useEffect(() => {
    if (!processing) return
    const t = setInterval(() => load().catch(() => {}), POLL_MS)
    return () => clearInterval(t)
  }, [processing, load])

  // Remember the page so reopening the document returns here.
  useEffect(() => {
    if (page == null) return
    const t = setTimeout(() => api.updateDocument(docId, { last_page: page }).catch(() => {}), SAVE_DELAY_MS)
    return () => clearTimeout(t)
  }, [page, docId])

  const go = useCallback(
    (p: number) => setSearchParams({ page: String(clamp(p, 1, pageCount)) }, { replace: true }),
    [pageCount, setSearchParams],
  )
  const zoomBy = useCallback((dir: 1 | -1) => setZoom((z) => stepZoom(z, dir)), [])
  const openSearch = useCallback(() => {
    setSidebar(true)
    setTab('search')
    setTimeout(() => searchInputRef.current?.focus(), 0)
  }, [])

  useEffect(() => writePref('reader.tab', tab), [tab])
  useEffect(() => writePref('reader.view', view), [view])

  // Keyboard navigation.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        openSearch()
        return
      }
      const t = e.target
      if (t instanceof Element && t.closest('input, textarea, select, [contenteditable="true"]')) return
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (page == null) return
      const keys: Record<string, () => void> = {
        ArrowRight: () => go(page + 1),
        ArrowDown: () => go(page + 1),
        PageDown: () => go(page + 1),
        j: () => go(page + 1),
        ArrowLeft: () => go(page - 1),
        ArrowUp: () => go(page - 1),
        PageUp: () => go(page - 1),
        k: () => go(page - 1),
        Home: () => go(1),
        End: () => go(pageCount),
        '+': () => zoomBy(1),
        '=': () => zoomBy(1),
        '-': () => zoomBy(-1),
        '0': () => setZoom(1),
        '/': () => openSearch(),
      }
      const action = keys[e.key]
      if (action) {
        e.preventDefault()
        action()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [page, pageCount, go, zoomBy, openSearch])

  const pageWidth = Math.max(200, Math.floor((mainWidth - 48) * zoom))
  const current = useMemo(() => pages.find((p) => p.number === page), [pages, page])

  if (error)
    return (
      <Page>
        <TopBar />
        <p role="alert" className="p-6 text-red-600">
          {error}
        </p>
      </Page>
    )

  return (
    <div className="flex h-screen flex-col bg-slate-50 text-[15px] text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <TopBar>
        {course && <Crumb to={`/courses/${course.id}`}>{course.name}</Crumb>}
        {doc && <Crumb>{doc.filename}</Crumb>}
        <div className="ms-auto flex items-center gap-2 text-sm">
          <button type="button" className={button} onClick={() => setSidebar((s) => !s)} aria-pressed={sidebar}>
            Sidebar
          </button>
          <button type="button" className={button} onClick={() => go((page ?? 1) - 1)} disabled={!page || page <= 1} aria-label="Previous page">
            ‹
          </button>
          <label className="flex items-center gap-1">
            <span className="sr-only">Page</span>
            <input
              key={page ?? 0}
              className={`${input} w-14 text-center`}
              defaultValue={page ?? ''}
              inputMode="numeric"
              aria-label="Page number"
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  const n = Number((e.target as HTMLInputElement).value)
                  if (n) go(n)
                }
              }}
            />
            <span className="text-slate-500">/ {doc?.page_count ?? '–'}</span>
          </label>
          <button
            type="button"
            className={button}
            onClick={() => go((page ?? 1) + 1)}
            disabled={!page || page >= pageCount}
            aria-label="Next page"
          >
            ›
          </button>
          <span className="mx-1 h-5 w-px bg-slate-200 dark:bg-slate-700" />
          <button type="button" className={button} onClick={() => zoomBy(-1)} aria-label="Zoom out">
            −
          </button>
          <button type="button" className={`${button} w-16`} onClick={() => setZoom(1)} title="Fit width">
            {Math.round(zoom * 100)}%
          </button>
          <button type="button" className={button} onClick={() => zoomBy(1)} aria-label="Zoom in">
            +
          </button>
          <span className="mx-1 h-5 w-px bg-slate-200 dark:bg-slate-700" />
          <div role="group" aria-label="View" className="flex">
            {(['pdf', 'image'] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                onClick={() => setView(v)}
                title={v === 'pdf' ? 'pdf.js with selectable text' : 'Stored page render (what the tutor sees)'}
                className={`${button} ${v === 'pdf' ? 'rounded-e-none' : 'rounded-s-none border-s-0'} ${
                  view === v ? 'bg-slate-200 dark:bg-slate-700' : ''
                }`}
              >
                {v === 'pdf' ? 'PDF' : 'Image'}
              </button>
            ))}
          </div>
        </div>
      </TopBar>

      {processing && doc && (
        <div className="border-b border-amber-200 bg-amber-50 px-4 py-1.5 text-sm text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
          Processing: {doc.pages_rendered} / {doc.page_count || '?'} pages rendered. You can read while it works.
        </div>
      )}
      {doc?.status === 'failed' && (
        <div role="alert" className="border-b border-red-200 bg-red-50 px-4 py-1.5 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">
          Ingest failed: {doc.error}
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {sidebar && (
          <aside className="flex w-72 shrink-0 flex-col border-e border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div role="tablist" className="flex border-b border-slate-200 text-sm dark:border-slate-800">
              {(['outline', 'pages', 'search'] as const).map((t) => (
                <button
                  key={t}
                  role="tab"
                  type="button"
                  aria-selected={tab === t}
                  onClick={() => (t === 'search' ? openSearch() : setTab(t))}
                  className={`flex-1 px-3 py-2 capitalize ${
                    tab === t
                      ? 'border-b-2 border-indigo-500 font-medium'
                      : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {tab === 'outline' && doc && page != null && <OutlinePanel outline={doc.outline} page={page} onGo={go} />}
              {tab === 'pages' && page != null && <PagesPanel pages={pages} page={page} onGo={go} />}
              {tab === 'search' && <SearchPanel docId={docId} onGo={go} inputRef={searchInputRef} />}
            </div>
          </aside>
        )}

        <main ref={mainRef} className="min-w-0 flex-1 overflow-auto" aria-label="Page view">
          <div className="flex justify-center p-6" style={{ minWidth: pageWidth + 48 }}>
            {doc && page != null && view === 'pdf' && (
              <Suspense fallback={<p className="p-8 text-slate-500">Loading viewer…</p>}>
                <PdfCanvas fileUrl={api.documentFileUrl(docId)} page={page} width={pageWidth} />
              </Suspense>
            )}
            {doc && page != null && view === 'image' && (
              current?.image_url ? (
                <img
                  src={assetUrl(current.image_url)}
                  alt={`Page ${page} as rendered at ingest`}
                  width={pageWidth}
                  className="h-auto bg-white shadow-lg"
                  data-testid="page-image"
                />
              ) : (
                <p className="p-8 text-slate-500">
                  {current?.error ? `This page failed to render: ${current.error}` : 'Rendering page image…'}
                </p>
              )
            )}
          </div>
        </main>
      </div>
    </div>
  )
}
