// Adapted from frontend/src/pages/ReaderPage.tsx (F-03, F-13). Changes: the PDF
// bytes come from Platform.files (or memory for an unsaved PDF), pdf.js renders in
// the page through react-pdf, the page lives in the hash (#doc-<id>-p<n>), search
// runs on an in-memory index, thumbnails render lazily, and the stored-image view is
// gone (pages are rendered on demand). A2 adds the skill map (sidebar), the tutor
// pane (right) and figure overlays.
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { Page as PdfPage } from 'react-pdf'
import 'react-pdf/dist/Page/TextLayer.css'
import { button, Crumb, input, LoadError, Page, TopBar, UsageNote } from '../components/Layout.tsx'
import { Snippet } from '../components/Snippet.tsx'
import { Splitter } from '../components/Splitter.tsx'
import { ingestPdf } from '../ingest/index.ts'
import { useApp } from '../lib/appContext.ts'
import { errorText, useLoad } from '../lib/load.ts'
import { clamp } from '../lib/format.ts'
import { takeCheckIntent } from '../lib/intent.ts'
import { getLocalPdf } from '../lib/localPdf.ts'
import { useNarrow } from '../lib/useNarrow.ts'
import type { Course, OutlineItem, Skill, StudyDoc } from '../lib/model.ts'
import { activeOutlineIndex, readPref, stepZoom, writePref } from '../lib/reader.ts'
import { navigate, routeHash } from '../lib/router.ts'
import { loadPdf } from '../pdf/pdfjs.ts'
import { getIndex, primeIndex, rememberPageText } from '../search/docIndex.ts'
import { isTextless, pageText } from '../pdf/render.ts'
import { validateVision } from '../tutor/calls.ts'
import type { SearchHit } from '../search/index.ts'
import type { Figure } from '../tutor/calls.ts'
import { FigureOverlay } from '../tutor/FigureOverlay.tsx'
import { RegionSelect } from '../tutor/RegionSelect.tsx'
import { HighlightLayer } from '../notes/HighlightLayer.tsx'
import { NotesPanel } from '../notes/NotesPanel.tsx'
import { SelectionBar } from '../notes/SelectionBar.tsx'
import { useSelectionSnapshot } from '../notes/useSelectionSnapshot.ts'
import { useNotes } from '../notes/useNotes.ts'
import type { Note } from '../lib/model.ts'
import { SkillPanel } from '../tutor/SkillPanel.tsx'
import { TutorPane, type TutorTab } from '../tutor/TutorPane.tsx'
import { useChat, useExplain, useVision, type StudyDoc as Study } from '../tutor/useStudy.ts'
import { useCheck } from '../tutor/useCheck.ts'
import { useTrace } from '../tutor/useTrace.ts'
import type { ExplainTarget } from '../tutor/calls.ts'
import { OpenWithoutSaving } from './LibraryPage.tsx'

const SAVE_DELAY_MS = 600
const TUTOR_WIDTH_KEY = 'reader.tutorWidth'
const TUTOR_DEFAULT = 432
const TUTOR_MIN = 300
/** The page view keeps at least this much room. */
const PAGE_MIN = 280

function readWidth(): number {
  try {
    const n = Number(localStorage.getItem(TUTOR_WIDTH_KEY))
    return Number.isFinite(n) && n >= TUTOR_MIN ? n : TUTOR_DEFAULT
  } catch {
    return TUTOR_DEFAULT
  }
}
type Tab = 'outline' | 'pages' | 'search' | 'notes' | 'skills'

function useElementWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [width, setWidth] = useState(800)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    // Debounced: while a divider is dragged, the PDF page re-fits once it settles.
    let t: ReturnType<typeof setTimeout> | undefined
    const ro = new ResizeObserver(([entry]) => {
      clearTimeout(t)
      const w = entry.contentRect.width
      // A hidden pane (phone layout) measures 0: keep the last width.
      if (w > 0) t = setTimeout(() => setWidth(w), 120)
    })
    ro.observe(el)
    return () => {
      clearTimeout(t)
      ro.disconnect()
    }
  }, [])
  return [ref, width] as const
}

function OutlinePanel({ outline, page, onGo, pending }: { outline: OutlineItem[]; page: number; onGo: (p: number) => void; pending?: boolean }) {
  const active = activeOutlineIndex(outline, page)
  const activeRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    activeRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [active])
  if (!outline.length)
    return <p className="p-4 text-sm text-slate-500">{pending ? 'Reading the outline…' : 'This document has no outline or headings.'}</p>
  return (
    <ol className="flex flex-col gap-px p-2 text-sm" aria-label="Outline">
      {outline.map((item, i) => {
        const current = i === active
        const level = Math.min(item.level, 4) - 1
        return (
          <li key={`${item.page}-${i}`}>
            <button
              ref={current ? activeRef : undefined}
              type="button"
              onClick={() => onGo(item.page)}
              aria-current={current ? 'true' : undefined}
              title={item.title}
              // Fixed layout for every row: page number left, title after it. Hebrew
              // titles read right-to-left inside their line but start at the same edge.
              className={`group grid w-full grid-cols-[2rem_1fr] items-start gap-2 rounded-md border-s-2 py-1.5 pe-2 text-left transition-colors ${
                current
                  ? 'border-indigo-500 bg-indigo-50 text-indigo-800 dark:bg-indigo-500/15 dark:text-indigo-200'
                  : 'border-transparent text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              <span
                className={`mt-px text-right text-xs leading-5 tabular-nums ${
                  current ? 'font-semibold text-indigo-600 dark:text-indigo-300' : 'text-slate-400 group-hover:text-slate-500'
                }`}
              >
                {item.page}
              </span>
              <span
                dir="auto"
                style={{ unicodeBidi: 'plaintext', textAlign: 'left', paddingLeft: `${level * 0.85}rem` }}
                className={`line-clamp-2 leading-5 ${current ? 'font-medium' : ''} ${level > 0 ? 'text-[13px] text-slate-500 dark:text-slate-400' : ''}`}
              >
                {item.title}
              </span>
            </button>
          </li>
        )
      })}
    </ol>
  )
}

/** Renders its page only once scrolled into view, so 300 pages don't render at once. */
function LazyThumb({ pdf, n }: { pdf: PDFDocumentProxy; n: number }) {
  const ref = useRef<HTMLSpanElement>(null)
  const [visible, setVisible] = useState(typeof IntersectionObserver === 'undefined')
  useEffect(() => {
    const el = ref.current
    if (!el || visible) return
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setVisible(true), { rootMargin: '300px' })
    io.observe(el)
    return () => io.disconnect()
  }, [visible])
  return (
    <span ref={ref} className="block min-h-24 w-full bg-white">
      {visible && (
        // react-pdf suspends while it loads its own parts: keep that local.
        <Suspense fallback={<span className="block h-24" />}>
          <PdfPage
            pdf={pdf}
            pageNumber={n}
            width={110}
            renderTextLayer={false}
            renderAnnotationLayer={false}
            loading={<span className="block h-24" />}
          />
        </Suspense>
      )}
    </span>
  )
}

function PagesPanel({ pdf, page, visualPages, onGo }: { pdf: PDFDocumentProxy; page: number; visualPages: Set<number>; onGo: (p: number) => void }) {
  const activeRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    activeRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [page])
  return (
    <div className="grid grid-cols-2 gap-3 p-3">
      {Array.from({ length: pdf.numPages }, (_, i) => i + 1).map((n) => (
        <button
          key={n}
          ref={n === page ? activeRef : undefined}
          type="button"
          onClick={() => onGo(n)}
          aria-label={`Page ${n}`}
          aria-current={n === page ? 'page' : undefined}
          className={`flex flex-col items-center gap-1 rounded p-1 ${
            n === page ? 'ring-2 ring-indigo-500' : 'hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <LazyThumb pdf={pdf} n={n} />
          <span className="text-xs text-slate-500">
            {n}
            {visualPages.has(n) && <span title="Mostly figures, diagrams or tables"> · visual</span>}
          </span>
        </button>
      ))}
    </div>
  )
}

function SearchPanel({
  indexKey,
  bytes,
  filename,
  onGo,
  inputRef,
}: {
  indexKey: string
  bytes: ArrayBuffer
  filename: string
  onGo: (p: number) => void
  inputRef: RefObject<HTMLInputElement | null>
}) {
  const [q, setQ] = useState('')
  const [index, setIndex] = useState<Awaited<ReturnType<typeof getIndex>> | null>(null)
  const [progress, setProgress] = useState({ done: 0, total: 0 })
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let alive = true
    getIndex(indexKey, bytes, filename, (p) => alive && setProgress(p)).then(
      (idx) => alive && setIndex(idx),
      (e: unknown) => alive && setError(errorText(e)),
    )
    return () => {
      alive = false
    }
  }, [indexKey, bytes, filename, attempt])

  const query = q.trim()
  const hits: SearchHit[] | null = useMemo(() => (index && query ? index.search(query) : null), [index, query])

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
      {!index && !error && (
        <p className="text-xs text-slate-500" role="status">
          {progress.total ? `Indexing page ${progress.done} of ${progress.total}…` : 'Indexing…'}
        </p>
      )}
      {error && (
        <p className="text-xs text-red-600">
          Couldn’t index this PDF: {error}{' '}
          <button type="button" className="underline" onClick={() => {
              setError(null)
              setAttempt((a) => a + 1)
            }}>
            Try again
          </button>
        </p>
      )}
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

interface ReaderSource {
  /** Search-index cache key (doc id + asset, or local:<name>). */
  indexKey: string
  filename: string
  bytes: ArrayBuffer
  outline: OutlineItem[]
  outlinePending?: boolean
  visualPages: number[]
  crumbs: Array<{ label: string; to?: string }>
  page: number
  go: (page: number) => void
  /** href of a page of this PDF, for [p.N] citations. */
  hrefFor: (page: number) => string
  /** Called once the page has stayed put for a moment (F-13). */
  onSettle?: (page: number) => void
  notice?: string
  /** A saved document and its course (skill map, stored vision results). */
  saved?: { doc: StudyDoc; course: Course; onDoc: (d: StudyDoc) => void }
}

/** Loads the PDF, then hands over to the study view. */
function Reader(src: ReaderSource) {
  const { bytes } = src
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null)
  const [pdfError, setPdfError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    const task = loadPdf(bytes)
    task.promise.then(
      (d) => alive && setPdf(d),
      (e: unknown) => alive && setPdfError(errorText(e)),
    )
    return () => {
      alive = false
      setPdf(null)
      void task.destroy()
    }
  }, [bytes])

  if (!pdf)
    return (
      <Page>
        <TopBar>
          {src.crumbs.map((c, i) => (
            <Crumb key={i} to={c.to}>
              {c.label}
            </Crumb>
          ))}
        </TopBar>
        {pdfError ? <LoadError message={`Could not open this PDF: ${pdfError}`} /> : <p className="p-8 text-slate-500">Opening PDF…</p>}
      </Page>
    )
  return <ReaderView {...src} pdf={pdf} />
}

/** Remembers the last text the user selected on the page (clicking a button can clear it). */
function usePageSelection(root: RefObject<HTMLElement | null>) {
  const last = useRef('')
  useEffect(() => {
    const onChange = () => {
      const sel = document.getSelection()
      const text = sel?.toString().trim() ?? ''
      if (text && sel?.anchorNode && root.current?.contains(sel.anchorNode)) last.current = text
    }
    document.addEventListener('selectionchange', onChange)
    return () => document.removeEventListener('selectionchange', onChange)
  }, [root])
  return useCallback(() => {
    const sel = document.getSelection()
    const now = sel?.toString().trim() ?? ''
    if (now && sel?.anchorNode && root.current?.contains(sel.anchorNode)) return now
    return last.current
  }, [root])
}

/** A scanned page (F-22): offer to have Claude read it, then show what it read. */
function ScanNotice(p: {
  read: string | null
  running: boolean
  canRead: boolean
  reason: string | null
  error: string | null
  shown: boolean
  onShow: () => void
  onRead: () => void
  narrow: boolean
}) {
  return (
    <div className={p.narrow ? 'px-2 pt-2' : 'px-4 pt-4'}>
      <div className="mx-auto flex max-w-2xl flex-col gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100">
        {p.read ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 flex-1">Scanned page: its text was read by Claude, so search, explanations and questions use it.</span>
            <button type="button" className={button} onClick={p.onShow} aria-expanded={p.shown}>
              {p.shown ? 'Hide text' : 'Show text'}
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 flex-1">
              This page is a scan or a photo: it has no text to search or quote.
              {p.canRead ? ' Claude can read it (one call, on your plan).' : p.reason ? ` ${p.reason}` : ''}
            </span>
            {p.canRead && (
              <button type="button" className={button} onClick={p.onRead} disabled={p.running}>
                {p.running ? 'Reading…' : 'Read this page'}
              </button>
            )}
          </div>
        )}
        {p.error && !p.read && <span className="text-xs text-red-700 dark:text-red-300">{p.error}</span>}
        {p.read && p.shown && (
          <div
            className="max-h-72 overflow-auto rounded border border-amber-200 bg-white p-2 whitespace-pre-wrap text-slate-800 dark:border-amber-500/30 dark:bg-slate-900 dark:text-slate-100"
            dir="auto"
          >
            {p.read}
          </div>
        )}
      </div>
    </div>
  )
}

function ReaderView(src: ReaderSource & { pdf: PDFDocumentProxy }) {
  const { pdf, bytes, go, saved } = src
  const { repo, platform } = useApp()
  const tabs: Tab[] = saved ? ['outline', 'pages', 'search', 'notes', 'skills'] : ['outline', 'pages', 'search']
  const [tab, setTab] = useState<Tab>(() => readPref('reader.tab', 'outline', tabs))
  const [zoom, setZoom] = useState(1)
  const [sidebar, setSidebar] = useState(true)
  // Arriving from Review or the course page: open the Check tab on that subskill.
  const [intent] = useState(() => (saved && platform.capabilities.sample.available ? takeCheckIntent(saved.course.id) : null))
  const [tutorOpen, setTutorOpen] = useState(
    () => platform.capabilities.sample.available && (!!intent || readPref('reader.tutor', 'open', ['open', 'closed']) === 'open'),
  )
  const [tutorTab, setTutorTab] = useState<TutorTab>(intent ? 'check' : 'explain')
  const [tutorWidth, setTutorWidth] = useState(() => readWidth())
  useEffect(() => {
    const t = setTimeout(() => writePref(TUTOR_WIDTH_KEY, String(tutorWidth)), 300)
    return () => clearTimeout(t)
  }, [tutorWidth])
  const [showFigures, setShowFigures] = useState(false)
  /** "Drag a box to explain" is on (F-32). */
  const [boxMode, setBoxMode] = useState<number | null>(null)
  // Phone layout: one pane at a time.
  const narrow = useNarrow()
  const [pane, setPane] = useState<'contents' | 'page' | 'tutor'>(intent ? 'tutor' : 'page')
  const [mainRef, mainWidth] = useElementWidth<HTMLDivElement>()
  const pageRef = useRef<HTMLDivElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const getSelection = usePageSelection(pageRef)
  const notes = useNotes(saved?.doc.id ?? null)

  // Scanned pages (F-22): text Claude read from them in earlier visits feeds search
  // and the tutor; a page with no text layer offers "Read this page".
  const savedDocId = saved?.doc.id
  useEffect(() => {
    if (!savedDocId) return
    repo.listPages(savedDocId).then(
      (recs) => {
        for (const r of recs) {
          const v = validateVision(r.vision)
          if (v?.ocrText) rememberPageText(src.indexKey, r.n, v.ocrText)
        }
      },
      () => undefined,
    )
  }, [savedDocId, repo, src.indexKey])
  const [textless, setTextless] = useState<Record<number, boolean>>({})
  const [showRead, setShowRead] = useState(false)
  const [focusNote, setFocusNote] = useState<string | null>(null)

  const pageCount = pdf.numPages
  const page = clamp(src.page, 1, pageCount)
  useEffect(() => {
    if (src.page !== page) go(page)
  }, [src.page, page, go])

  useEffect(() => {
    let alive = true
    pageText(pdf, page).then(
      (t) => alive && setTextless((m) => (m[page] === isTextless(t) ? m : { ...m, [page]: isTextless(t) })),
      () => undefined,
    )
    return () => {
      alive = false
    }
  }, [pdf, page])

  const onSettle = src.onSettle
  useEffect(() => {
    if (!onSettle) return
    const t = setTimeout(() => onSettle(page), SAVE_DELAY_MS)
    return () => clearTimeout(t)
  }, [page, onSettle])

  // The course skill map (saved documents only).
  const courseId = saved?.course.id
  const loadedSkills = useLoad(`skills-${courseId ?? 'none'}`, () => (courseId ? repo.listSkills(courseId) : Promise.resolve([])))
  const [skills, setSkills] = useState<Skill[]>([])
  const [seenSkills, setSeenSkills] = useState<Skill[] | undefined>(undefined)
  if (loadedSkills.data && loadedSkills.data !== seenSkills) {
    setSeenSkills(loadedSkills.data)
    setSkills(loadedSkills.data)
  }

  const study: Study = useMemo(
    () => ({ key: src.indexKey, docId: saved?.doc.id ?? null, name: src.filename, pdf, course: saved?.course ?? null, skills }),
    [src.indexKey, saved?.doc.id, saved?.course, src.filename, pdf, skills],
  )
  const vision = useVision(study, page)
  const explain = useExplain(study, vision, page)
  const chat = useChat(study, vision, page)
  const check = useCheck(study, saved?.course ?? null, saved?.doc ?? null, skills, setSkills, page)
  const trace = useTrace(study, vision, page)

  const goClamped = useCallback((p: number) => go(clamp(p, 1, pageCount)), [go, pageCount])
  /** From the outline, search, skills or a citation: on a phone, also show the page. */
  const goFromPanel = useCallback(
    (p: number) => {
      goClamped(p)
      if (narrow) setPane('page')
    },
    [goClamped, narrow],
  )
  const tutorAvailable = platform.capabilities.sample.available

  // ...and ask its question once the skill map is loaded (the click there was the user's action).
  const intentDone = useRef(false)
  useEffect(() => {
    if (intentDone.current || !intent || !loadedSkills.data) return
    intentDone.current = true
    if (skills.some((s) => s.slug === intent)) check.start(intent)
  }, [intent, loadedSkills.data, skills, check])
  const zoomBy = useCallback((dir: 1 | -1) => setZoom((z) => stepZoom(z, dir)), [])
  const openSearch = useCallback(() => {
    setSidebar(true)
    setTab('search')
    setTimeout(() => searchInputRef.current?.focus(), 0)
  }, [])
  const explainFigure = useCallback(
    (f: Figure) => {
      setTutorOpen(true)
      setTutorTab('explain')
      setPane('tutor')
      explain.start({ target: { kind: 'figure', figure: f }, page })
    },
    [explain, page],
  )

  useEffect(() => writePref('reader.tab', tab), [tab])
  useEffect(() => writePref('reader.tutor', tutorOpen ? 'open' : 'closed'), [tutorOpen])

  // Keyboard navigation (same keys as frontend/).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        openSearch()
        return
      }
      const t = e.target
      if (t instanceof Element && t.closest('input, textarea, select, [contenteditable="true"], [role="alertdialog"], [role="separator"]')) return
      if (e.ctrlKey || e.metaKey || e.altKey) return
      const keys: Record<string, () => void> = {
        ArrowRight: () => goClamped(page + 1),
        ArrowDown: () => goClamped(page + 1),
        PageDown: () => goClamped(page + 1),
        j: () => goClamped(page + 1),
        ArrowLeft: () => goClamped(page - 1),
        ArrowUp: () => goClamped(page - 1),
        PageUp: () => goClamped(page - 1),
        k: () => goClamped(page - 1),
        Home: () => goClamped(1),
        End: () => goClamped(pageCount),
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
  }, [page, pageCount, goClamped, zoomBy, openSearch])

  const pageWidth = Math.max(200, Math.floor((mainWidth - (narrow ? 16 : 48)) * zoom))
  const visual = useMemo(() => new Set(src.visualPages), [src.visualPages])
  const figuresHere = vision.result?.figures.filter((f) => f.bbox) ?? []
  // "Figures" on visual-heavy pages, or wherever the vision pass found some (SPEC.md 9).
  const figuresButton = tutorAvailable && (visual.has(page) || figuresHere.length > 0)
  const canBox = tutorAvailable && platform.capabilities.images.available
  const boxing = boxMode === page
  const [snap, clearSnap] = useSelectionSnapshot(pageRef, !boxing)
  const notesHere = notes.notes.filter((n) => n.page === page && n.rects.length > 0)
  const openNote = (n: Note) => {
    setSidebar(true)
    setTab('notes')
    setPane('contents')
    setFocusNote(n.id)
  }
  const endSelection = () => {
    document.getSelection()?.removeAllRanges()
    clearSnap()
  }

  return (
    <div className="flex h-screen flex-col bg-slate-50 text-[15px] text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <TopBar>
        {(narrow ? src.crumbs.slice(-1) : src.crumbs).map((c, i) => (
          <Crumb key={i} to={c.to}>
            {c.label}
          </Crumb>
        ))}
        <div className="ms-auto flex shrink-0 items-center gap-1.5 text-sm sm:gap-2">
          <UsageNote />
          <span className="mx-1 h-5 w-px bg-slate-200 dark:bg-slate-700" />
          {!narrow && (
            <button type="button" className={button} onClick={() => setSidebar((s) => !s)} aria-pressed={sidebar}>
              Sidebar
            </button>
          )}
          <button type="button" className={button} onClick={() => goClamped(page - 1)} disabled={page <= 1} aria-label="Previous page">
            ‹
          </button>
          <label className="flex items-center gap-1">
            <span className="sr-only">Page</span>
            <input
              key={page}
              className={`${input} w-14 text-center`}
              defaultValue={page}
              inputMode="numeric"
              aria-label="Page number"
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  const n = Number((e.target as HTMLInputElement).value)
                  if (n) goClamped(n)
                }
              }}
            />
            <span className="text-slate-500">/ {pageCount}</span>
          </label>
          <button type="button" className={button} onClick={() => goClamped(page + 1)} disabled={page >= pageCount} aria-label="Next page">
            ›
          </button>
          {!narrow && (
            <>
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
            </>
          )}
          {figuresButton && (
            <button
              type="button"
              className={button}
              aria-pressed={showFigures && figuresHere.length > 0}
              disabled={vision.status === 'running' || vision.status === 'loading'}
              title={vision.status === 'ready' ? 'Show the figures found on this page' : 'Find the figures on this page (asks Claude)'}
              onClick={() => {
                if (vision.status === 'ready') setShowFigures((s) => !s)
                else
                  void vision.run().then((r) => {
                    if (r) setShowFigures(true)
                  })
              }}
            >
              {vision.status === 'running' ? 'Finding…' : 'Figures'}
            </button>
          )}
          {canBox && (
            <button
              type="button"
              className={button}
              aria-pressed={boxing}
              aria-label="Explain an area of the page"
              title="Drag a box over any part of the page to have it explained"
              onClick={() => {
                setBoxMode(boxing ? null : page)
                if (narrow) setPane('page')
              }}
            >
              {narrow ? (
                '▭'
              ) : (
                <>
                  <span className="xl:hidden">Area</span>
                  <span className="hidden xl:inline">Explain area</span>
                </>
              )}
            </button>
          )}
          {tutorAvailable && !narrow && (
            <button type="button" className={button} onClick={() => setTutorOpen((o) => !o)} aria-pressed={tutorOpen}>
              Tutor
            </button>
          )}
        </div>
      </TopBar>
      {src.notice && (
        <div className="border-b border-amber-200 bg-amber-50 px-4 py-1.5 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          {src.notice}
        </div>
      )}
      {!tutorAvailable && (
        <div className="border-b border-slate-200 px-4 py-1.5 text-sm text-slate-600 dark:border-slate-800 dark:text-slate-300">
          {platform.capabilities.sample.reason}
        </div>
      )}

      {narrow && (
        <div role="tablist" aria-label="Panes" className="flex border-b border-slate-200 bg-white text-sm dark:border-slate-800 dark:bg-slate-900">
          {(['contents', 'page', ...(tutorAvailable ? (['tutor'] as const) : [])] as const).map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={pane === k}
              onClick={() => setPane(k)}
              className={`flex-1 px-2 py-2.5 capitalize ${pane === k ? 'border-b-2 border-indigo-500 font-medium' : 'text-slate-500'}`}
            >
              {k}
            </button>
          ))}
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {(narrow || sidebar) && (
          <aside
            className={`flex-col bg-white dark:bg-slate-900 ${
              narrow ? (pane === 'contents' ? 'flex min-w-0 flex-1' : 'hidden') : 'flex w-72 shrink-0 border-e border-slate-200 dark:border-slate-800'
            }`}
          >
            <div role="tablist" className="flex border-b border-slate-200 text-sm dark:border-slate-800">
              {tabs.map((t) => (
                <button
                  key={t}
                  role="tab"
                  type="button"
                  aria-selected={tab === t}
                  onClick={() => (t === 'search' ? openSearch() : setTab(t))}
                  className={`flex-1 px-2 py-2 capitalize ${
                    tab === t ? 'border-b-2 border-indigo-500 font-medium' : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {tab === 'outline' && <OutlinePanel outline={src.outline} page={page} onGo={goFromPanel} pending={src.outlinePending} />}
              {tab === 'pages' && <PagesPanel pdf={pdf} page={page} visualPages={visual} onGo={goFromPanel} />}
              {tab === 'search' && (
                <SearchPanel indexKey={src.indexKey} bytes={bytes} filename={src.filename} onGo={goFromPanel} inputRef={searchInputRef} />
              )}
              {tab === 'notes' && saved && <NotesPanel notes={notes} docName={src.filename} page={page} onGo={goFromPanel} focusId={focusNote} />}
              {tab === 'skills' && saved && (
                <SkillPanel
                  study={study}
                  doc={saved.doc}
                  course={saved.course}
                  bytes={bytes}
                  skills={skills}
                  onSkills={setSkills}
                  onDoc={saved.onDoc}
                  onGo={goFromPanel}
                  page={page}
                />
              )}
            </div>
          </aside>
        )}

        <main ref={mainRef} className={`min-w-0 flex-1 overflow-auto ${narrow && pane !== 'page' ? 'hidden' : ''}`} aria-label="Page view">
          {textless[page] && (
            <ScanNotice
              read={vision.result?.ocrText ?? null}
              running={vision.status === 'running'}
              canRead={tutorAvailable && platform.capabilities.images.available}
              reason={(!tutorAvailable ? platform.capabilities.sample.reason : platform.capabilities.images.reason) ?? null}
              error={vision.status === 'error' ? (vision.error?.message ?? null) : null}
              shown={showRead}
              onShow={() => setShowRead((s) => !s)}
              onRead={() => {
                void vision.run().then((r) => r?.ocrText && setShowRead(true))
              }}
              narrow={narrow}
            />
          )}
          <div className={`flex justify-center ${narrow ? 'p-2' : 'p-6'}`} style={{ minWidth: pageWidth + (narrow ? 16 : 48) }}>
            <div ref={pageRef} className="relative">
              {/* react-pdf suspends while it loads its own parts; a boundary here keeps
                  the reader (and its open PDF) mounted instead of the whole app. */}
              <Suspense fallback={<div style={{ width: pageWidth, height: pageWidth * 0.7 }} className="bg-white" />}>
                <PdfPage
                  pdf={pdf}
                  pageNumber={page}
                  width={pageWidth}
                  renderAnnotationLayer={false}
                  renderTextLayer
                  className="shadow-lg"
                  loading={<div style={{ width: pageWidth, height: pageWidth * 0.7 }} className="bg-white" />}
                  error={<p className="p-8 text-red-600">Could not render this page.</p>}
                />
              </Suspense>
              {notesHere.length > 0 && <HighlightLayer notes={notesHere} onOpen={openNote} />}
              {showFigures && figuresHere.length > 0 && !boxing && <FigureOverlay figures={figuresHere} onExplain={explainFigure} />}
              {snap && !boxing && (
                <SelectionBar
                  snap={snap}
                  canHighlight={!!saved}
                  canExplain={tutorAvailable}
                  onHighlight={(color) => {
                    notes.add(page, snap.text, snap.boxes, color)
                    endSelection()
                  }}
                  onNote={() => {
                    const n = notes.add(page, snap.text, snap.boxes)
                    endSelection()
                    if (n) openNote(n)
                  }}
                  onExplain={() => {
                    setTutorOpen(true)
                    setTutorTab('explain')
                    setPane('tutor')
                    explain.start({ target: { kind: 'selection', text: snap.text }, page })
                    endSelection()
                  }}
                />
              )}
              {boxing && (
                <RegionSelect
                  onCancel={() => setBoxMode(null)}
                  onExplain={(bbox) => {
                    setBoxMode(null)
                    setTutorOpen(true)
                    setTutorTab('explain')
                    setPane('tutor')
                    explain.start({ target: { kind: 'region', bbox }, page })
                  }}
                />
              )}
            </div>
          </div>
        </main>

        {tutorAvailable && tutorOpen && !narrow && (
          <Splitter
            label="Resize the tutor"
            width={tutorWidth}
            min={TUTOR_MIN}
            max={() => window.innerWidth - (sidebar ? 288 : 0) - PAGE_MIN}
            onWidth={setTutorWidth}
            onReset={() => setTutorWidth(TUTOR_DEFAULT)}
          />
        )}
        {tutorAvailable && (narrow ? pane === 'tutor' : tutorOpen) && (
          <TutorPane
            width={narrow ? null : tutorWidth}
            page={page}
            tab={tutorTab}
            onTab={setTutorTab}
            explain={explain}
            vision={vision}
            chat={chat}
            getSelection={getSelection}
            onCite={goFromPanel}
            pageHref={src.hrefFor}
            onShowFigures={() => setShowFigures(true)}
            check={check}
            trace={trace}
            onExplainMissed={(t: ExplainTarget) => {
              setTutorTab('explain')
              explain.start({ target: t, page })
            }}
          />
        )}
      </div>
    </div>
  )
}

/** A saved document: #doc-<id>-p<n>. */
export function DocReader({ id, page }: { id: string; page: number }) {
  const { platform, repo } = useApp()
  const [phase, setPhase] = useState('Loading document…')
  const loaded = useLoad(`doc-${id}`, async () => {
    setPhase('Loading document…')
    const found = await repo.getDoc(id)
    if (!found) return null
    // Record the open (one write per open); the row is kept current for page saves.
    const doc = { ...found, lastOpenedAt: Date.now() }
    repo.saveDoc(doc).catch(() => undefined)
    const course: Course | null = await repo.getCourse(doc.courseId).catch(() => null)
    setPhase('Loading PDF…')
    const bytes = await platform.files.load(doc.assetId)
    return { doc, course, bytes }
  })
  const docRef = useRef<StudyDoc | null>(null)
  const [doc, setDoc] = useState<StudyDoc | null>(null)
  const [seen, setSeen] = useState<typeof loaded.data>(undefined)
  if (loaded.data && loaded.data !== seen) {
    setSeen(loaded.data)
    setDoc(loaded.data.doc)
  }
  useEffect(() => {
    docRef.current = doc
  }, [doc])

  const go = useCallback((p: number) => navigate({ name: 'doc', id, page: p }), [id])
  const hrefFor = useCallback((p: number) => routeHash({ name: 'doc', id, page: p }), [id])
  const onSettle = useCallback(
    (p: number) => {
      const d = docRef.current
      if (!d || d.lastPage === p) return
      const next = { ...d, lastPage: p }
      docRef.current = next
      setDoc(next)
      repo.saveDoc(next).catch(() => undefined) // F-13; the store skips unchanged writes
    },
    [repo],
  )
  const onDoc = useCallback((d: StudyDoc) => {
    docRef.current = d
    setDoc(d)
  }, [])

  if (loaded.error)
    return (
      <Page>
        <TopBar />
        <LoadError message={loaded.error} onRetry={loaded.reload} />
      </Page>
    )
  if (loaded.loading || loaded.data === undefined)
    return (
      <Page>
        <TopBar />
        <p className="p-6 text-slate-500" role="status">
          {phase}
        </p>
      </Page>
    )
  if (loaded.data === null || !doc)
    return (
      <Page>
        <TopBar />
        <p className="p-6">
          This document doesn’t exist (it may have been deleted).{' '}
          <a className="underline" href="#library">
            Back to the library
          </a>
        </p>
      </Page>
    )
  const { course, bytes } = loaded.data
  return (
    <Reader
      key={doc.id}
      // The index key includes the asset, so a replaced file gets a fresh index.
      indexKey={`${doc.id}:${doc.assetId}`}
      filename={doc.filename}
      bytes={bytes}
      outline={doc.outline}
      visualPages={doc.visualPages}
      crumbs={[...(course ? [{ label: course.name, to: routeHash({ name: 'course', id: course.id }) }] : []), { label: doc.filename }]}
      page={page}
      go={go}
      hrefFor={hrefFor}
      onSettle={onSettle}
      saved={course ? { doc, course, onDoc } : undefined}
    />
  )
}

/** A PDF opened without saving: #read-p<n>. Lives in memory for this page load. */
export function LocalReader({ page }: { page: number }) {
  const local = getLocalPdf()
  const [info, setInfo] = useState<{ outline: OutlineItem[]; visualPages: number[] } | null>(null)
  useEffect(() => {
    if (!local) return
    let alive = true
    ingestPdf(local.bytes, local.name, 'full').then(
      (r) => {
        primeIndex(`local:${local.name}`, r.pages)
        if (alive) setInfo({ outline: r.outline, visualPages: local.visualPages ?? r.visualPages })
      },
      () => alive && setInfo({ outline: [], visualPages: local.visualPages ?? [] }),
    )
    return () => {
      alive = false
    }
  }, [local])
  const go = useCallback((p: number) => navigate({ name: 'read', page: p }), [])
  const hrefFor = useCallback((p: number) => routeHash({ name: 'read', page: p }), [])
  if (!local)
    return (
      <Page>
        <TopBar />
        <div className="flex flex-wrap items-center gap-3 p-6">
          <span>An unsaved file only stays open until the page reloads.</span>
          <OpenWithoutSaving label="Open it again" />
        </div>
      </Page>
    )
  return (
    <Reader
      key={`local:${local.name}`}
      indexKey={`local:${local.name}`}
      filename={local.name}
      bytes={local.bytes}
      outline={info?.outline ?? []}
      outlinePending={!info}
      visualPages={info?.visualPages ?? []}
      crumbs={[{ label: local.name }]}
      page={page}
      go={go}
      hrefFor={hrefFor}
      notice="Not saved: this file closes when the page reloads."
    />
  )
}
