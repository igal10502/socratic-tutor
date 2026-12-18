// Study aids (#aids-<courseId>, F-21; skill: "Session end", study aids): flashcards
// with a flip view, a one-page cheat sheet and practice problems with a separate
// answer key. Each is one Claude call from a click, stored as the course's latest.
// Exports are Copy buttons (Markdown, Anki CSV), and "Save as PDF" adds the aid to
// the course's documents (downloads are blocked in an artifact, SPEC.md 4.4).
import { useEffect, useRef, useState } from 'react'
import { CopyBox } from '../components/CopyBox.tsx'
import { button, Crumb, LoadError, Page, primaryButton, TopBar, UsageNote } from '../components/Layout.tsx'
import { Markdown } from '../components/Markdown.tsx'
import { ingestPdf } from '../ingest/index.ts'
import { useApp } from '../lib/appContext.ts'
import { convertLazy } from '../lib/convertLazy.ts'
import { useLoad } from '../lib/load.ts'
import type { AidKind, Course, Skill, StudyDoc } from '../lib/model.ts'
import { routeHash } from '../lib/router.ts'
import { addFiles } from '../lib/upload.ts'
import type { PlatformError } from '../platform/types.ts'
import { ankiCsv, flashcardsMarkdown, practiceMarkdown, readStoredAids, type Aids } from '../tutor/aids.ts'
import { cheatSheetCall, flashcardsCall, practiceCall, validateFlashcards, validatePractice, type Flashcard, type PracticeProblem } from '../tutor/calls.ts'
import { ctxFor, loadCourseMaterial, materialText } from '../tutor/material.ts'
import { failure, type Failure } from '../tutor/useStudy.ts'

const TABS: Array<{ kind: AidKind; label: string }> = [
  { kind: 'flashcards', label: 'Flashcards' },
  { kind: 'cheatSheet', label: 'Cheat sheet' },
  { kind: 'practice', label: 'Practice problems' },
]

export default function AidsPage({ courseId }: { courseId: string }) {
  const { platform, repo, tutor } = useApp()
  const loaded = useLoad(`aids-${courseId}`, async () => {
    const [course, skills, docs, mistakes, fc, cs, pr] = await Promise.all([
      repo.getCourse(courseId),
      repo.listSkills(courseId),
      repo.listDocs(courseId),
      repo.listMistakes(courseId),
      repo.getAid(courseId, 'flashcards').catch(() => null),
      repo.getAid(courseId, 'cheatSheet').catch(() => null),
      repo.getAid(courseId, 'practice').catch(() => null),
    ])
    const aids = readStoredAids(fc, cs, pr)
    return { course, skills, docs, mistakes, aids }
  })
  const [tab, setTab] = useState<AidKind>('flashcards')
  const [aids, setAids] = useState<Aids | null>(null)
  const [busy, setBusy] = useState<{ kind: AidKind; label: string } | null>(null)
  const [streamed, setStreamed] = useState('')
  const [error, setError] = useState<Failure | null>(null)
  const ctl = useRef<AbortController | null>(null)
  useEffect(() => () => ctl.current?.abort(), [])

  if (loaded.error)
    return (
      <Page>
        <TopBar />
        <LoadError message={loaded.error} onRetry={loaded.reload} />
      </Page>
    )
  const data = loaded.data
  const course = data?.course ?? null
  const current = aids ?? data?.aids ?? null
  const tutorReason = !platform.capabilities.sample.available ? platform.capabilities.sample.reason : null

  const make = async (kind: AidKind) => {
    if (!course || !data) return
    const c = new AbortController()
    ctl.current = c
    setError(null)
    setStreamed('')
    try {
      setBusy({ kind, label: 'Reading the course material…' })
      const material = materialText(await loadCourseMaterial({ platform, repo }, data.skills, data.docs, { signal: c.signal }))
      const ctx = ctxFor(course, data.skills)
      const misconceptions = data.mistakes.filter((m) => m.open).map((m) => m.misconception)
      const label = { flashcards: 'Making flashcards…', cheatSheet: 'Writing the cheat sheet…', practice: 'Writing practice problems…' }[kind]
      setBusy({ kind, label })
      let value: Flashcard[] | PracticeProblem[] | string
      if (kind === 'cheatSheet') {
        const r = await tutor.run(cheatSheetCall(ctx, material, misconceptions), { signal: c.signal, onText: (t) => setStreamed(t) })
        value = r.text.trim()
        if (!value) throw { code: 'invalid_json', message: 'empty cheat sheet' } satisfies PlatformError
      } else {
        const raw = await tutor.runJson(kind === 'flashcards' ? flashcardsCall(ctx, material, misconceptions) : practiceCall(ctx, material), { signal: c.signal })
        const v = kind === 'flashcards' ? validateFlashcards(raw) : validatePractice(raw)
        if (!v) throw { code: 'invalid_json', message: `${kind} had the wrong shape` } satisfies PlatformError
        value = v
      }
      await repo.saveAid({ courseId, kind, data: value, at: Date.now() }).catch(() => undefined)
      setAids((a) => ({ ...(a ?? data.aids), [kind]: value }))
    } catch (e) {
      const f = failure(e)
      if (f.action !== 'idle') setError(f)
    } finally {
      setBusy(null)
    }
  }

  return (
    <Page>
      <TopBar>
        {course && <Crumb to={routeHash({ name: 'course', id: course.id })}>{course.name}</Crumb>}
        <Crumb>Study aids</Crumb>
        <span className="ms-auto">
          <UsageNote />
        </span>
      </TopBar>
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
        {loaded.loading && !data && <p className="text-slate-500">Loading…</p>}
        {data && !course && (
          <p>
            This course doesn’t exist. <a className="underline" href="#library">Back to the library</a>
          </p>
        )}
        {course && data && current && (
          <div className="flex flex-col gap-5">
            <h1 className="text-2xl font-semibold tracking-tight">Study aids</h1>
            {data.skills.length === 0 && <p className="text-slate-600 dark:text-slate-300">Build a skill map first: the aids are made from the subskills and their pages.</p>}
            {tutorReason && <p className="text-sm text-amber-700 dark:text-amber-400">{tutorReason}</p>}
            <div role="tablist" className="flex border-b border-slate-200 text-sm dark:border-slate-800">
              {TABS.map((t) => (
                <button
                  key={t.kind}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.kind}
                  onClick={() => setTab(t.kind)}
                  className={`px-3 py-2 ${tab === t.kind ? 'border-b-2 border-indigo-500 font-medium' : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'}`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            {(() => {
              const has = tab === 'flashcards' ? !!current.flashcards : tab === 'cheatSheet' ? !!current.cheatSheet : !!current.practice
              const disabled = !!busy || !!tutorReason || data.skills.length === 0
              return (
                <div className="flex flex-wrap items-center gap-3">
                  <button type="button" className={has ? button : primaryButton} disabled={disabled} onClick={() => void make(tab)}>
                    {has ? 'Make new ones' : `Make ${TABS.find((t) => t.kind === tab)!.label.toLowerCase()}`}
                  </button>
                  <span className="text-xs text-slate-500">One Claude call. Uses every subskill’s pages and your open misconceptions.</span>
                </div>
              )
            })()}
            {busy && busy.kind === tab && (
              <div className="flex items-center gap-3 text-sm text-slate-500" role="status">
                <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-indigo-500" />
                <span className="flex-1">{busy.label}</span>
                <button type="button" className={button} onClick={() => ctl.current?.abort()}>
                  Stop
                </button>
              </div>
            )}
            {error && (
              <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-500/10 dark:text-red-300">
                {error.message}
              </div>
            )}

            {tab === 'flashcards' && current.flashcards && <FlashcardsView course={course} cards={current.flashcards} skills={data.skills} />}
            {tab === 'cheatSheet' && busy?.kind === 'cheatSheet' && streamed && <Markdown text={streamed} streaming />}
            {tab === 'cheatSheet' && !busy && current.cheatSheet && <CheatSheetView course={course} text={current.cheatSheet} />}
            {tab === 'practice' && current.practice && <PracticeView course={course} problems={current.practice} />}
          </div>
        )}
      </main>
    </Page>
  )
}

/** "Save as PDF": the Markdown goes through the normal upload path and becomes a course document. */
function SaveAsPdf({ course, name, markdown }: { course: Course; name: string; markdown: string }) {
  const { platform, repo } = useApp()
  const [state, setState] = useState<{ kind: 'idle' } | { kind: 'saving'; label: string } | { kind: 'done'; doc: StudyDoc } | { kind: 'error'; message: string }>({ kind: 'idle' })
  if (!platform.capabilities.assets.available) return null
  if (state.kind === 'done')
    return (
      <a className={button} href={routeHash({ name: 'doc', id: state.doc.id, page: 1 })}>
        Open the PDF
      </a>
    )
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        className={button}
        disabled={state.kind === 'saving'}
        title="Adds it to this course's documents as a PDF"
        onClick={async () => {
          setState({ kind: 'saving', label: 'Making the PDF…' })
          const file = new File([markdown], `${name}.md`, { type: 'text/markdown' })
          const added = await addFiles({ platform, repo, ingest: ingestPdf, convert: convertLazy }, course.id, [file], (_i, st) => {
            if (st.state === 'rejected') setState({ kind: 'error', message: st.reason })
            else if (st.state !== 'done') setState({ kind: 'saving', label: st.state === 'converting' ? 'Making the PDF…' : 'Saving…' })
          })
          if (added[0]) setState({ kind: 'done', doc: added[0] })
        }}
      >
        {state.kind === 'saving' ? state.label : 'Save as PDF in this course'}
      </button>
      {state.kind === 'error' && <span className="text-xs text-red-600">{state.message}</span>}
    </span>
  )
}

function FlashcardsView({ course, cards, skills }: { course: Course; cards: Flashcard[]; skills: Skill[] }) {
  const [order, setOrder] = useState(() => cards.map((_, i) => i))
  const [i, setI] = useState(0)
  const [flipped, setFlipped] = useState(false)
  const [exporting, setExporting] = useState<'md' | 'anki' | null>(null)
  const [seen, setSeen] = useState(cards)
  if (seen !== cards) {
    setSeen(cards)
    setOrder(cards.map((_, k) => k))
    setI(0)
    setFlipped(false)
  }
  const card = cards[order[i]] ?? cards[0]
  const go = (d: number) => {
    setI((x) => (x + d + cards.length) % cards.length)
    setFlipped(false)
  }
  const md = flashcardsMarkdown(course.name, cards)
  return (
    <section aria-label="Flashcards" className="flex flex-col gap-3">
      <button
        type="button"
        onClick={() => setFlipped((f) => !f)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') go(1)
          if (e.key === 'ArrowLeft') go(-1)
        }}
        aria-label={flipped ? 'Answer side: click to see the question' : 'Question side: click to see the answer'}
        className={`flex min-h-48 flex-col items-center justify-center gap-2 rounded-xl border p-6 text-center shadow-sm transition-colors ${
          flipped ? 'border-indigo-300 bg-indigo-50 dark:border-indigo-500/40 dark:bg-indigo-500/10' : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
        }`}
      >
        <span className="text-xs tracking-wide text-slate-500 uppercase">{flipped ? 'Answer' : 'Question'}</span>
        <div className="text-start">
          <Markdown text={flipped ? card.back : card.front} />
        </div>
        {card.skill && skills.length > 0 && (
          <span className="text-xs text-slate-500" dir="auto">
            {card.skill}
          </span>
        )}
      </button>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={button} onClick={() => go(-1)} aria-label="Previous card">
          ‹
        </button>
        <span className="text-sm tabular-nums">
          {i + 1} / {cards.length}
        </span>
        <button type="button" className={button} onClick={() => go(1)} aria-label="Next card">
          ›
        </button>
        <button
          type="button"
          className={button}
          onClick={() => {
            const o = cards.map((_, k) => k)
            for (let k = o.length - 1; k > 0; k--) {
              const j = Math.floor(Math.random() * (k + 1))
              ;[o[k], o[j]] = [o[j], o[k]]
            }
            setOrder(o)
            setI(0)
            setFlipped(false)
          }}
        >
          Shuffle
        </button>
        <span className="text-xs text-slate-500">Click the card to flip it; ← → move.</span>
      </div>
      <div className="flex flex-wrap gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
        <button type="button" className={button} aria-expanded={exporting === 'md'} onClick={() => setExporting(exporting === 'md' ? null : 'md')}>
          Markdown
        </button>
        <button type="button" className={button} aria-expanded={exporting === 'anki'} onClick={() => setExporting(exporting === 'anki' ? null : 'anki')}>
          Anki (CSV)
        </button>
        <SaveAsPdf course={course} name={`Flashcards - ${course.name}`} markdown={md} />
      </div>
      {exporting === 'md' && <CopyBox text={md} label="Copy as Markdown" rows={10} />}
      {exporting === 'anki' && (
        <div className="flex flex-col gap-2">
          <p className="text-xs text-slate-500">Paste into a file named flashcards.csv, then in Anki use File › Import.</p>
          <CopyBox text={ankiCsv(cards)} label="Copy CSV for Anki" rows={10} />
        </div>
      )}
    </section>
  )
}

function CheatSheetView({ course, text }: { course: Course; text: string }) {
  const [exporting, setExporting] = useState(false)
  return (
    <section aria-label="Cheat sheet" className="flex flex-col gap-3">
      <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <Markdown text={text} />
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} aria-expanded={exporting} onClick={() => setExporting((x) => !x)}>
          Markdown
        </button>
        <SaveAsPdf course={course} name={`Cheat sheet - ${course.name}`} markdown={text} />
      </div>
      {exporting && <CopyBox text={text} label="Copy as Markdown" rows={12} />}
    </section>
  )
}

function PracticeView({ course, problems }: { course: Course; problems: PracticeProblem[] }) {
  const [open, setOpen] = useState<Set<number>>(new Set())
  const [exporting, setExporting] = useState<'problems' | 'key' | null>(null)
  const problemsMd = practiceMarkdown(course.name, problems, false)
  const keyMd = practiceMarkdown(course.name, problems, true)
  return (
    <section aria-label="Practice problems" className="flex flex-col gap-3">
      <ol className="flex flex-col gap-3">
        {problems.map((p, i) => (
          <li key={i} className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <p className="mb-2 text-xs text-slate-500" dir="auto">
              {i + 1}. {p.skill} · level {p.level}
            </p>
            <Markdown text={p.problem} />
            <button
              type="button"
              className="mt-2 text-sm text-indigo-600 hover:underline dark:text-indigo-400"
              aria-expanded={open.has(i)}
              onClick={() =>
                setOpen((s) => {
                  const n = new Set(s)
                  if (n.has(i)) n.delete(i)
                  else n.add(i)
                  return n
                })
              }
            >
              {open.has(i) ? 'Hide the answer' : 'Show the answer'}
            </button>
            {open.has(i) && (
              <div className="mt-2 rounded-md bg-slate-50 p-3 dark:bg-slate-950">
                <Markdown text={p.answer} />
              </div>
            )}
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} aria-expanded={exporting === 'problems'} onClick={() => setExporting(exporting === 'problems' ? null : 'problems')}>
          Problems (Markdown)
        </button>
        <button type="button" className={button} aria-expanded={exporting === 'key'} onClick={() => setExporting(exporting === 'key' ? null : 'key')}>
          Answer key (Markdown)
        </button>
        <SaveAsPdf course={course} name={`Practice - ${course.name}`} markdown={problemsMd} />
      </div>
      {exporting === 'problems' && <CopyBox text={problemsMd} label="Copy the problems" rows={10} />}
      {exporting === 'key' && <CopyBox text={keyMd} label="Copy the answer key" rows={10} />}
    </section>
  )
}
