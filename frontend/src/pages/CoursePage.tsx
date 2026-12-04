import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { Crumb, Page, TopBar, button, input } from '../components/Layout'
import { UploadDropzone } from '../components/UploadDropzone'
import { api, MODES, type Course, type Mode, type StudyDocument, type UploadResult } from '../lib/api'
import { examCountdown, formatBytes } from '../lib/format'

const POLL_MS = 1500

function StatusCell({ doc }: { doc: StudyDocument }) {
  if (doc.status === 'ready')
    return (
      <span className="text-emerald-700 dark:text-emerald-400">
        Ready{doc.pages_failed > 0 && ` · ${doc.pages_failed} page(s) failed`}
      </span>
    )
  if (doc.status === 'failed')
    return <span className="text-red-600 dark:text-red-400" title={doc.error ?? ''}>Failed: {doc.error}</span>
  const pct = doc.page_count ? Math.round((doc.pages_rendered / doc.page_count) * 100) : 0
  return (
    <span className="flex items-center gap-2">
      <span className="text-slate-500">{doc.status === 'queued' ? 'Queued' : `Rendering ${pct}%`}</span>
      <span className="h-1.5 w-24 overflow-hidden rounded bg-slate-200 dark:bg-slate-800">
        <span className="block h-full bg-indigo-500 transition-all" style={{ width: `${pct}%` }} />
      </span>
    </span>
  )
}

export default function CoursePage() {
  const courseId = Number(useParams().courseId)
  const navigate = useNavigate()
  const [course, setCourse] = useState<Course | null>(null)
  const [docs, setDocs] = useState<StudyDocument[]>([])
  const [error, setError] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)
  const [lastUpload, setLastUpload] = useState<UploadResult | null>(null)

  const refresh = useCallback(async () => {
    const [c, d] = await Promise.all([api.getCourse(courseId), api.listDocuments(courseId)])
    setCourse(c)
    setDocs(d)
  }, [courseId])

  useEffect(() => {
    let alive = true
    Promise.all([api.getCourse(courseId), api.listDocuments(courseId)])
      .then(([c, d]) => {
        if (!alive) return
        setCourse(c)
        setDocs(d)
      })
      .catch((e) => alive && setError(String(e)))
    return () => {
      alive = false
    }
  }, [courseId])

  // Poll while anything is still being ingested (figures "light up" as they finish).
  const busy = docs.some((d) => d.status === 'queued' || d.status === 'processing')
  useEffect(() => {
    if (!busy) return
    const t = setInterval(() => refresh().catch(() => {}), POLL_MS)
    return () => clearInterval(t)
  }, [busy, refresh])

  const upload = async (files: File[]) => {
    setUploading(true)
    setError(null)
    try {
      setLastUpload(await api.uploadDocuments(courseId, files))
      await refresh()
    } catch (e) {
      setError(String(e))
    } finally {
      setUploading(false)
    }
  }

  const updateCourse = async (patch: { mode?: Mode; deadline?: string | null }) => {
    setCourse(await api.updateCourse(courseId, patch))
  }

  const removeDoc = async (doc: StudyDocument) => {
    if (!confirm(`Delete "${doc.filename}" and its page images? This can't be undone.`)) return
    await api.deleteDocument(doc.id)
    await refresh()
  }

  const removeCourse = async () => {
    if (!course || !confirm(`Delete the course "${course.name}" and all its PDFs? This can't be undone.`))
      return
    await api.deleteCourse(courseId)
    navigate('/')
  }

  if (error && !course)
    return (
      <Page>
        <TopBar />
        <p role="alert" className="p-6 text-red-600">
          {error}
        </p>
      </Page>
    )

  return (
    <Page>
      <TopBar>{course && <Crumb>{course.name}</Crumb>}</TopBar>
      <main className="mx-auto w-full max-w-5xl flex-1 px-6 py-8">
        {course && (
          <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight" dir="auto">
                {course.name}
              </h1>
              {examCountdown(course.deadline) && (
                <p className="mt-1 text-sm font-medium text-indigo-600 dark:text-indigo-400">
                  {examCountdown(course.deadline)}
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <label className="flex flex-col gap-1 text-sm">
                Mode
                <select
                  className={input}
                  value={course.mode}
                  onChange={(e) => updateCourse({ mode: e.target.value as Mode })}
                >
                  {MODES.map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-sm">
                Exam date
                <input
                  type="date"
                  className={input}
                  value={course.deadline ?? ''}
                  onChange={(e) => updateCourse({ deadline: e.target.value || null })}
                />
              </label>
            </div>
          </div>
        )}

        <UploadDropzone onFiles={upload} busy={uploading} />
        {error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}
        {lastUpload && lastUpload.rejected.length > 0 && (
          <ul role="alert" className="mt-3 text-sm text-red-600">
            {lastUpload.rejected.map((r) => (
              <li key={r.filename}>
                {r.filename}: {r.reason}
              </li>
            ))}
          </ul>
        )}

        <section className="mt-8">
          <h2 className="mb-3 font-semibold">Documents</h2>
          {docs.length === 0 ? (
            <p className="text-slate-500">No PDFs yet.</p>
          ) : (
            <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
              {docs.map((doc) => (
                <li key={doc.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3" data-testid="doc-row">
                  <Link
                    to={`/documents/${doc.id}`}
                    className="min-w-0 flex-1 truncate font-medium hover:underline"
                    dir="auto"
                  >
                    {doc.filename}
                  </Link>
                  <span className="text-sm text-slate-500">
                    {doc.kind} · {doc.page_count || '–'} pages · {formatBytes(doc.size_bytes)}
                  </span>
                  <span className="text-sm">
                    <StatusCell doc={doc} />
                  </span>
                  <span className="flex gap-2">
                    <Link to={`/documents/${doc.id}`} className={button}>
                      Open
                    </Link>
                    <button type="button" className={button} onClick={() => removeDoc(doc)} aria-label={`Delete ${doc.filename}`}>
                      Delete
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="mt-12 border-t border-slate-200 pt-6 dark:border-slate-800">
          <button type="button" className={`${button} text-red-600`} onClick={removeCourse}>
            Delete course
          </button>
        </section>
      </main>
    </Page>
  )
}
