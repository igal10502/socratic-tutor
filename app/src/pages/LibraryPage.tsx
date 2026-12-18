// Adapted from frontend/src/pages/LibraryPage.tsx: courses come from the Platform
// store, links are hash routes, and a PDF can be opened without saving (A-02).
import { useRef, useState, type FormEvent } from 'react'
import { Bar } from '../components/Bar.tsx'
import { button, input, LoadError, Page, primaryButton, ReviewLink, TopBar, UsageNote } from '../components/Layout.tsx'
import { useApp } from '../lib/appContext.ts'
import { errorText, useLoad } from '../lib/load.ts'
import { examCountdown, localDate, plural, relativeTime } from '../lib/format.ts'
import { MODES, newId, type Course, type Mode } from '../lib/model.ts'
import { setLocalPdf } from '../lib/localPdf.ts'
import { convertLazy } from '../lib/convertLazy.ts'
import { ACCEPT, detectFile, kindLabel } from '../convert/detect.ts'
import { navigate, routeHash } from '../lib/router.ts'
import { isDue, overall } from '../tutor/engine.ts'

function NewCourseForm({ onCreated }: { onCreated: (c: Course) => void }) {
  const { repo } = useApp()
  const [name, setName] = useState('')
  const [mode, setMode] = useState<Mode>('course')
  const [deadline, setDeadline] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return
    setBusy(true)
    setError(null)
    const course: Course = {
      id: newId(),
      name: name.trim().slice(0, 200),
      mode,
      deadline: deadline || null,
      teachingLanguage: 'auto',
      createdAt: Date.now(),
      lastOpenedAt: null,
    }
    try {
      await repo.saveCourse(course)
      onCreated(course)
    } catch (err) {
      setError(errorText(err))
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-3" aria-label="New course">
      <label className="flex w-full flex-col gap-1 text-sm sm:w-auto">
        Course name
        <input
          className={`${input} w-full sm:w-64`}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Operating Systems"
          dir="auto"
          required
        />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Mode
        <select className={input} value={mode} onChange={(e) => setMode(e.target.value as Mode)}>
          {MODES.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Exam date (optional)
        <input type="date" className={input} value={deadline} onChange={(e) => setDeadline(e.target.value)} />
      </label>
      <button type="submit" className={primaryButton} disabled={busy || !name.trim()}>
        Create course
      </button>
      {error && <p className="w-full text-sm text-red-600">{error}</p>}
    </form>
  )
}

interface CourseSummary {
  course: Course
  docCount: number
  pageCount: number
  skillCount: number
  /** Overall %, or null before a skill map exists. */
  overall: number | null
  due: number
}

function CourseCard({ summary }: { summary: CourseSummary }) {
  const { course } = summary
  const countdown = examCountdown(course.deadline)
  return (
    <a
      href={routeHash({ name: 'course', id: course.id })}
      className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-5 transition-shadow hover:shadow-md dark:border-slate-800 dark:bg-slate-900"
    >
      <div className="flex items-start justify-between gap-3">
        <h3 className="font-semibold" dir="auto">
          {course.name}
        </h3>
        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300">
          {course.mode}
        </span>
      </div>
      <p className="text-sm text-slate-600 dark:text-slate-400">
        {plural(summary.docCount, 'document')} · {plural(summary.pageCount, 'page')}
      </p>
      {summary.overall !== null ? (
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <Bar level={(summary.overall / 100) * 5} />
          <span className="text-slate-600 dark:text-slate-300">{summary.overall}%</span>
          {summary.due > 0 && (
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900 dark:bg-amber-500/20 dark:text-amber-200">{summary.due} due today</span>
          )}
        </p>
      ) : (
        <p className="text-xs text-slate-500">{summary.docCount ? 'No skill map yet' : 'Add a lecture to start'}</p>
      )}
      <div className="mt-auto flex items-center justify-between text-sm text-slate-500">
        <span>Last studied {relativeTime(course.lastOpenedAt)}</span>
        {countdown && <span className="font-medium text-indigo-600 dark:text-indigo-400">{countdown}</span>}
      </div>
    </a>
  )
}

/** A-02: read a file without saving it, whatever the platform can do. Non-PDFs are converted in the browser. */
export function OpenWithoutSaving({ label = 'Open a file without saving' }: { label?: string }) {
  const ref = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  return (
    <span className="inline-flex items-center gap-2">
      <button type="button" className={button} disabled={status !== null} onClick={() => ref.current?.click()}>
        {label}
      </button>
      {status && <span className="text-sm text-slate-500">{status}</span>}
      {error && <span className="text-sm text-red-600">{error}</span>}
      <input
        ref={ref}
        type="file"
        accept={ACCEPT}
        hidden
        onChange={async (e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (!file) return
          setError(null)
          if (file.size === 0) {
            setError(`${file.name}: The file is empty.`)
            return
          }
          try {
            const detected = detectFile(file.name, new Uint8Array(await file.slice(0, 4096).arrayBuffer()))
            if (!detected.ok) {
              setError(`${file.name}: ${detected.reason}`)
              return
            }
            const kind = detected.kind
            if (kind === 'pdf') {
              setLocalPdf({ name: file.name, bytes: await file.arrayBuffer() })
            } else {
              const from = kindLabel(kind)
              setStatus(`Converting from ${from}…`)
              const converted = await convertLazy(file, kind, (p) =>
                setStatus(p.total ? `Converting from ${from}: ${p.done} of ${p.total}` : `Converting from ${from}…`),
              )
              setLocalPdf({ name: file.name, bytes: converted.pdf.slice().buffer, visualPages: converted.visualPages })
            }
            navigate({ name: 'read', page: 1 })
          } catch (err) {
            const convertFailed = (err as { code?: string } | null)?.code === 'convert_failed'
            setError(`${file.name}: ${convertFailed && err instanceof Error ? err.message : errorText(err)}`)
          } finally {
            setStatus(null)
          }
        }}
      />
    </span>
  )
}

export default function LibraryPage() {
  const { platform, repo } = useApp()
  const canSave = platform.capabilities.db.available
  const courses = useLoad('library', async (): Promise<CourseSummary[]> => {
    if (!canSave) return []
    const [cs, docs] = await Promise.all([repo.listCourses(), repo.listDocs()])
    const today = localDate()
    return Promise.all(
      cs.map(async (course) => {
        const mine = docs.filter((d) => d.courseId === course.id)
        const skills = await repo.listSkills(course.id).catch(() => [])
        return {
          course,
          docCount: mine.length,
          pageCount: mine.reduce((n, d) => n + d.pageCount, 0),
          skillCount: skills.length,
          overall: skills.length ? overall(skills.map((s) => s.level)) : null,
          due: skills.filter((s) => isDue(s.review, today)).length,
        }
      }),
    )
  })
  const due = courses.data ? courses.data.reduce((n, s) => n + s.due, 0) : null

  return (
    <Page>
      <TopBar>
        <span className="ms-auto flex items-center gap-3">
          <UsageNote />
          {canSave && <ReviewLink due={due} />}
        </span>
      </TopBar>
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">Library</h1>
          <OpenWithoutSaving />
        </div>
        {canSave && (
          <section className="mb-8 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h2 className="mb-3 font-semibold">New course</h2>
            <NewCourseForm onCreated={(c) => navigate({ name: 'course', id: c.id })} />
          </section>
        )}

        {courses.error && <LoadError message={courses.error} onRetry={courses.reload} />}
        {courses.loading && !courses.data && <p className="text-slate-500">Loading your courses…</p>}
        {canSave && courses.data && courses.data.length === 0 && (
          <div className="rounded-xl border border-dashed border-slate-300 p-6 text-slate-600 dark:border-slate-700 dark:text-slate-300">
            <p className="font-medium">No courses yet.</p>
            <ol className="mt-2 list-decimal space-y-1 ps-5 text-sm">
              <li>Create a course above (pick exam mode and a date if you have an exam).</li>
              <li>Drop your lecture files into it: PDF, PowerPoint, Word or text.</li>
              <li>Open a lecture, build its skill map, then explain and check yourself.</li>
            </ol>
          </div>
        )}
        {courses.data && courses.data.length > 0 && (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" data-testid="course-grid">
            {courses.data.map((s) => (
              <CourseCard key={s.course.id} summary={s} />
            ))}
          </div>
        )}
      </main>
    </Page>
  )
}
