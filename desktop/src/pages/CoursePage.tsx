// Adapted from frontend/src/pages/CoursePage.tsx: records from the Platform store,
// ingest in the browser (no polling), in-page dialogs instead of confirm().
import { useState } from 'react'
import { useConfirm } from '../components/useConfirm.tsx'
import { Bar } from '../components/Bar.tsx'
import { button, Crumb, input, LoadError, Page, primaryButton, ReviewLink, TopBar, UsageNote } from '../components/Layout.tsx'
import { CourseSearch } from '../components/CourseSearch.tsx'
import { ResumeImport } from '../components/ResumeImport.tsx'
import { UploadDropzone } from '../components/UploadDropzone.tsx'
import { ingestPdf } from '../ingest/index.ts'
import { useApp } from '../lib/appContext.ts'
import { errorText, useLoad } from '../lib/load.ts'
import { daysUntil, examCountdown, formatBytes, localDate, plural } from '../lib/format.ts'
import { practise } from '../lib/intent.ts'
import { MODES, type Course, type Mode, type Skill, type StudyDoc } from '../lib/model.ts'
import { navigate, routeHash } from '../lib/router.ts'
import { addFiles, deleteCourse, deleteDocument, type FileStatus } from '../lib/upload.ts'
import { convertLazy } from '../lib/convertLazy.ts'
import { kindLabel } from '../convert/detect.ts'
import { cramPlan, isDue, overall, suggestCram } from '../tutor/engine.ts'
import { dueLabel } from '../tutor/review.ts'

const convert = convertLazy

function statusText(s: FileStatus): string {
  switch (s.state) {
    case 'waiting':
      return 'Waiting'
    case 'converting':
      return s.total ? `Converting from ${kindLabel(s.kind)}: ${s.done} of ${s.total}` : `Converting from ${kindLabel(s.kind)}…`
    case 'reading':
      return s.total ? `Reading page ${s.done} of ${s.total}` : 'Opening'
    case 'uploading':
      return 'Uploading'
    case 'saving':
      return 'Saving'
    case 'done':
      return `Added · ${plural(s.doc.pageCount, 'page')}`
    case 'rejected':
      return `Not added: ${s.reason}`
  }
}

export default function CoursePage({ courseId }: { courseId: string }) {
  const { platform, repo } = useApp()
  const deps = { platform, repo }
  const [dialog, confirm] = useConfirm()
  const loaded = useLoad(`course-${courseId}`, async () => {
    const [found, docs, skills, mistakes] = await Promise.all([
      repo.getCourse(courseId),
      repo.listDocs(courseId),
      repo.listSkills(courseId).catch((): Skill[] => []),
      repo.listMistakes(courseId).catch(() => []),
    ])
    // Record the visit: one write per open.
    const course = found ? { ...found, lastOpenedAt: Date.now() } : null
    if (course) repo.saveCourse(course).catch(() => undefined)
    return { course, docs, skills, openMistakes: mistakes.filter((m) => m.open) }
  })
  const [course, setCourse] = useState<Course | null>(null)
  const [docs, setDocs] = useState<StudyDoc[]>([])
  const [seen, setSeen] = useState<typeof loaded.data>(undefined)
  const [uploads, setUploads] = useState<Array<{ name: string; status: FileStatus }>>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Take freshly loaded records into local, editable state.
  if (loaded.data && loaded.data !== seen) {
    setSeen(loaded.data)
    setCourse(loaded.data.course)
    setDocs(loaded.data.docs)
  }

  const upload = async (files: File[]) => {
    setBusy(true)
    setError(null)
    setUploads(files.map((f) => ({ name: f.name, status: { state: 'waiting' } })))
    try {
      const added = await addFiles({ ...deps, ingest: ingestPdf, convert }, courseId, files, (i, status) =>
        setUploads((u) => u.map((x, j) => (j === i ? { ...x, status } : x))),
      )
      setDocs((d) => [...d, ...added])
    } finally {
      setBusy(false)
    }
  }

  const updateCourse = async (patch: { mode?: Mode; deadline?: string | null; teachingLanguage?: string }) => {
    if (!course) return
    const next = { ...course, ...patch }
    setCourse(next)
    try {
      await repo.saveCourse(next)
    } catch (e) {
      setError(errorText(e))
    }
  }

  const removeDoc = async (doc: StudyDoc) => {
    const ok = await confirm({
      title: `Delete “${doc.filename}”?`,
      body: 'The PDF is removed from this course and from the artifact’s storage. This can’t be undone.',
      confirmLabel: 'Delete',
      danger: true,
    })
    if (!ok) return
    try {
      await deleteDocument(deps, doc)
      setDocs((d) => d.filter((x) => x.id !== doc.id))
    } catch (e) {
      setError(errorText(e))
    }
  }

  const removeCourse = async () => {
    if (!course) return
    const ok = await confirm({
      title: `Delete the course “${course.name}”?`,
      body: `This deletes the course and its ${plural(docs.length, 'document')}. This can’t be undone.`,
      confirmLabel: 'Delete course',
      danger: true,
    })
    if (!ok) return
    try {
      await deleteCourse(deps, courseId)
      navigate({ name: 'library' })
    } catch (e) {
      setError(errorText(e))
    }
  }

  if (loaded.error) {
    return (
      <Page>
        <TopBar />
        <LoadError message={loaded.error} onRetry={loaded.reload} />
      </Page>
    )
  }
  if (!loaded.loading && !loaded.data?.course) {
    return (
      <Page>
        <TopBar />
        <p className="p-6">
          This course doesn’t exist (it may have been deleted).{' '}
          <a className="underline" href="#library">
            Back to the library
          </a>
        </p>
      </Page>
    )
  }

  const assets = platform.capabilities.assets
  const skills = loaded.data?.skills ?? []
  const today = localDate()
  const dueHere = skills.filter((s) => isDue(s.review, today)).length
  const daysLeft = course?.deadline ? daysUntil(course.deadline) : null
  const openMistakes = loaded.data?.openMistakes ?? []
  // Same ranking as the Check tab: exam weight (pages) and open misconceptions × gap to level 4.
  const cram =
    course?.mode === 'cram' && skills.length
      ? cramPlan(skills.map((s) => ({ id: s.slug, state: s, weight: s.pages.length, openMistakes: openMistakes.filter((m) => m.skillSlug === s.slug).length })))
      : null
  const ordered = cram ? [...cram.ranked, ...cram.skipped].map((id) => skills.find((s) => s.slug === id)!) : skills
  return (
    <Page>
      <TopBar>
        {course && <Crumb>{course.name}</Crumb>}
        <span className="ms-auto flex items-center gap-3">
          <UsageNote />
          <ReviewLink due={loaded.data ? dueHere : null} />
        </span>
      </TopBar>
      {dialog}
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
        {course && suggestCram(course.mode, daysLeft) && (
          <div role="status" className="mb-6 flex flex-wrap items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
            <span className="min-w-0 flex-1">
              {examCountdown(course.deadline)}. Cram mode puts the highest-yield subskills first and keeps explanations and questions short.
            </span>
            <button type="button" className={primaryButton} onClick={() => updateCourse({ mode: 'cram' })}>
              Switch to cram mode
            </button>
          </div>
        )}
        {!course && <p className="text-slate-500">Loading…</p>}
        {course && (
          <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight" dir="auto">
                {course.name}
              </h1>
              {examCountdown(course.deadline) && (
                <p className="mt-1 text-sm font-medium text-indigo-600 dark:text-indigo-400">{examCountdown(course.deadline)}</p>
              )}
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <label className="flex flex-col gap-1 text-sm">
                Mode
                <select className={input} value={course.mode} onChange={(e) => updateCourse({ mode: e.target.value as Mode })}>
                  {MODES.map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-sm">
                Tutor language
                <select
                  className={input}
                  value={['auto', 'English', 'Hebrew'].includes(course.teachingLanguage) ? course.teachingLanguage : 'auto'}
                  onChange={(e) => updateCourse({ teachingLanguage: e.target.value })}
                  title="Code and technical terms stay in English either way"
                >
                  <option value="auto">Follow me</option>
                  <option value="English">English</option>
                  <option value="Hebrew">עברית (Hebrew)</option>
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

        <UploadDropzone onFiles={upload} busy={busy} disabledReason={assets.available ? undefined : assets.reason} />
        {error && (
          <p role="alert" className="mt-3 text-sm text-red-600">
            {error}
          </p>
        )}
        {uploads.length > 0 && (
          <ul className="mt-3 space-y-1 text-sm" aria-label="Upload progress" aria-live="polite">
            {uploads.map((u, i) => (
              <li key={i} className={u.status.state === 'rejected' ? 'text-red-600' : 'text-slate-600 dark:text-slate-300'}>
                <span className="font-medium" dir="auto">
                  {u.name}
                </span>
                : {statusText(u.status)}
              </li>
            ))}
          </ul>
        )}

        {course && docs.length > 0 && (
          <div className="mt-8">
            <CourseSearch course={course} docs={docs} skills={skills} />
          </div>
        )}

        {course && docs.length > 0 && (
          <section className="mt-8" aria-label="Skill map">
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-semibold">Skill map</h2>
              {skills.length > 0 && (
                <span className="text-sm text-slate-500">
                  Overall {overall(skills.map((s) => s.level))}% · {plural(openMistakes.length, 'open misconception')}
                </span>
              )}
            </div>
            {skills.length > 0 && (
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <a className={button} href={routeHash({ name: 'assess', id: courseId })}>
                  Final assessment
                </a>
                <a className={button} href={routeHash({ name: 'aids', id: courseId })}>
                  Study aids
                </a>
                {daysLeft !== null && daysLeft >= 0 && daysLeft <= 7 && (
                  <span className="text-xs text-indigo-600 dark:text-indigo-400">Recommended before the exam: an assessment shows the top gaps.</span>
                )}
              </div>
            )}
            {skills.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-300 p-4 text-sm text-slate-600 dark:border-slate-700 dark:text-slate-300">
                No skill map yet. Open a document and use <b>Build skill map</b> in its Skills tab.
              </p>
            ) : (
              <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
                {ordered.map((s) => (
                  <li key={s.slug} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5">
                    <span className="min-w-0 flex-1 basis-full sm:basis-auto" dir="auto">
                      {s.name}
                      {cram?.skipped.includes(s.slug) && <span className="ms-2 text-xs text-slate-500">low yield</span>}
                    </span>
                    <span className="flex items-center gap-2 text-xs text-slate-500">
                      <Bar level={s.level} /> {s.level}/5
                    </span>
                    <span className={`w-28 text-xs ${isDue(s.review, today) ? 'text-amber-700 dark:text-amber-400' : 'text-slate-500'}`}>
                      {s.review ? `review ${dueLabel(s.review.due, today)}` : ''}
                    </span>
                    <button type="button" className={button} onClick={() => practise(s, docs)}>
                      {isDue(s.review, today) ? 'Review now' : 'Practise'}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        <section className="mt-8">
          <h2 className="mb-3 font-semibold">Documents</h2>
          {course && docs.length === 0 ? (
            <p className="text-slate-500">No documents yet. Drop lecture slides, notes or past papers above.</p>
          ) : (
            <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
              {docs.map((doc) => {
                const href = routeHash({ name: 'doc', id: doc.id, page: doc.lastPage })
                return (
                  <li key={doc.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3" data-testid="doc-row">
                    <a href={href} className="min-w-0 flex-1 truncate font-medium hover:underline" dir="auto">
                      {doc.filename}
                    </a>
                    <span className="text-sm text-slate-500">
                      {doc.kind}
                      {doc.source && ` (from ${kindLabel(doc.source)})`} · {plural(doc.pageCount, 'page')} · {formatBytes(doc.sizeBytes)}
                      {doc.lastPage > 1 && ` · at p. ${doc.lastPage}`}
                    </span>
                    <span className="flex gap-2">
                      <a href={href} className={button}>
                        Open
                      </a>
                      <button
                        type="button"
                        className={button}
                        onClick={() => removeDoc(doc)}
                        aria-label={`Delete ${doc.filename}`}
                        disabled={!assets.available}
                      >
                        Delete
                      </button>
                    </span>
                  </li>
                )
              })}
            </ul>
          )}
        </section>

        {course && (
          <section className="mt-8">
            <ResumeImport course={course} skills={skills} openMistakes={openMistakes} onDone={loaded.reload} />
          </section>
        )}

        {course && (
          <section className="mt-12 border-t border-slate-200 pt-6 dark:border-slate-800">
            <button type="button" className={`${button} text-red-600`} onClick={removeCourse} disabled={busy || (!assets.available && docs.length > 0)}>
              Delete course
            </button>
          </section>
        )}
      </main>
    </Page>
  )
}
