import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router'
import { HealthBadge } from '../components/HealthBadge'
import { Page, TopBar, input, primaryButton } from '../components/Layout'
import { api, MODES, type Course, type Mode } from '../lib/api'
import { examCountdown, relativeTime } from '../lib/format'

function NewCourseForm({ onCreated }: { onCreated: (c: Course) => void }) {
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
    try {
      onCreated(await api.createCourse({ name: name.trim(), mode, deadline: deadline || null }))
    } catch (err) {
      setError(String(err))
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-3" aria-label="New course">
      <label className="flex flex-col gap-1 text-sm">
        Course name
        <input
          className={`${input} w-64`}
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
        <input
          type="date"
          className={input}
          value={deadline}
          onChange={(e) => setDeadline(e.target.value)}
        />
      </label>
      <button type="submit" className={primaryButton} disabled={busy || !name.trim()}>
        Create course
      </button>
      {error && <p className="w-full text-sm text-red-600">{error}</p>}
    </form>
  )
}

function CourseCard({ course }: { course: Course }) {
  const countdown = examCountdown(course.deadline)
  return (
    <Link
      to={`/courses/${course.id}`}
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
        {course.document_count} {course.document_count === 1 ? 'PDF' : 'PDFs'} · {course.page_count} pages
      </p>
      <div className="mt-auto flex items-center justify-between text-sm text-slate-500">
        <span>Last studied {relativeTime(course.last_opened_at)}</span>
        {countdown && <span className="font-medium text-indigo-600 dark:text-indigo-400">{countdown}</span>}
      </div>
    </Link>
  )
}

export default function LibraryPage() {
  const [courses, setCourses] = useState<Course[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const navigate = useNavigate()

  useEffect(() => {
    api
      .listCourses()
      .then(setCourses)
      .catch((e) => setError(String(e)))
  }, [])

  return (
    <Page>
      <TopBar />
      <main className="mx-auto w-full max-w-5xl flex-1 px-6 py-8">
        <h1 className="mb-6 text-2xl font-semibold tracking-tight">Library</h1>
        <section className="mb-8 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="mb-3 font-semibold">New course</h2>
          <NewCourseForm onCreated={(c) => navigate(`/courses/${c.id}`)} />
        </section>

        {error && <p role="alert" className="text-red-600">{error}</p>}
        {courses && courses.length === 0 && (
          <p className="text-slate-500">No courses yet. Create one, then drop your lecture PDFs into it.</p>
        )}
        {courses && courses.length > 0 && (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" data-testid="course-grid">
            {courses.map((c) => (
              <CourseCard key={c.id} course={c} />
            ))}
          </div>
        )}
      </main>
      <footer className="border-t border-slate-200 px-6 py-3 dark:border-slate-800">
        <HealthBadge />
      </footer>
    </Page>
  )
}
