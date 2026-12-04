// The course skill map in the reader's sidebar (F-04, F-10 display). Building the
// map from this PDF is call (b), on a click; the result is merged into the course
// map and stored. Levels come only from code (A3); here they show as 10-cell bars.
import { useRef, useState } from 'react'
import { useConfirm } from '../components/useConfirm.tsx'
import { button, input, primaryButton } from '../components/Layout.tsx'
import { useApp } from '../lib/appContext.ts'
import type { Course, Skill, StudyDoc } from '../lib/model.ts'
import { getIndex } from '../search/docIndex.ts'
import { PROMPT_VERSION, skillMapCall, validateSkillMap } from './calls.ts'
import { useTutorState } from './client.ts'
import { mergeSkills, overallPercent } from './skills.ts'
import { courseContext, failure, type Failure, type StudyDoc as Study } from './useStudy.ts'

export function Bar({ level }: { level: number }) {
  const cells = Math.max(0, Math.min(10, Math.round(level * 2)))
  return (
    <span className="font-mono text-xs tracking-tighter text-indigo-600 dark:text-indigo-400" aria-label={`Level ${level} of 5`}>
      {'█'.repeat(cells)}
      <span className="text-slate-300 dark:text-slate-600">{'░'.repeat(10 - cells)}</span>
    </span>
  )
}

interface Props {
  study: Study
  doc: StudyDoc
  course: Course
  bytes: ArrayBuffer
  skills: Skill[]
  onSkills: (s: Skill[]) => void
  onDoc: (d: StudyDoc) => void
  onGo: (page: number) => void
  page: number
}

export function SkillPanel({ study, doc, course, bytes, skills, onSkills, onDoc, onGo, page }: Props) {
  const { repo, tutor } = useApp()
  const t = useTutorState(tutor)
  const [dialog, confirm] = useConfirm()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<Failure | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const ctl = useRef<AbortController | null>(null)

  const build = async () => {
    const c = new AbortController()
    ctl.current = c
    setError(null)
    setBusy('Reading the pages…')
    try {
      const index = await getIndex(`${doc.id}:${doc.assetId}`, bytes, doc.filename)
      const firstLines = Array.from({ length: doc.pageCount }, (_, i) => index.pageText(i + 1).slice(0, 200))
      setBusy('Building the skill map…')
      const spec = skillMapCall(
        courseContext(study, page),
        { name: doc.filename, pageCount: doc.pageCount, outline: doc.outline, firstLines },
        skills.map((s) => s.name),
      )
      const proposed = validateSkillMap(await tutor.runJson(spec, { signal: c.signal }), doc.pageCount)
      if (!proposed) throw { code: 'invalid_json', message: 'skill map reply had the wrong shape' }
      setBusy('Saving…')
      const merged = mergeSkills(course.id, skills, doc.id, proposed, Date.now())
      for (const [i, s] of merged.skills.entries()) if (merged.changed.includes(s.slug)) await repo.saveSkill(s, i)
      const nextDoc = { ...doc, skillMapVersion: PROMPT_VERSION.skillMap }
      await repo.saveDoc(nextDoc)
      onSkills(merged.skills)
      onDoc(nextDoc)
    } catch (e) {
      const f = failure(e)
      if (f.action !== 'idle') setError(f)
    } finally {
      setBusy(null)
    }
  }

  const rename = async (s: Skill) => {
    const name = draft.trim().slice(0, 80)
    setEditing(null)
    if (!name || name === s.name) return
    const next = { ...s, name, updatedAt: Date.now() }
    const order = skills.indexOf(s)
    await repo.saveSkill(next, order)
    onSkills(skills.map((x) => (x === s ? next : x)))
  }

  const remove = async (s: Skill) => {
    const ok = await confirm({
      title: `Remove “${s.name}” from the skill map?`,
      body: 'Its level and history are removed too. This can’t be undone.',
      confirmLabel: 'Remove',
      danger: true,
    })
    if (!ok) return
    await repo.deleteSkill(s.courseId, s.slug)
    onSkills(skills.filter((x) => x !== s))
  }

  const built = doc.skillMapVersion === PROMPT_VERSION.skillMap
  return (
    <div className="flex flex-col gap-3 p-3 text-sm">
      {dialog}
      <div className="flex items-baseline justify-between">
        <span className="font-semibold">Skill map</span>
        <span className="text-xs text-slate-500">Overall {overallPercent(skills)}%</span>
      </div>
      {skills.length === 0 && <p className="text-slate-500">No subskills yet.</p>}
      <ol className="flex flex-col gap-2">
        {skills.map((s) => {
          const here = s.pages.filter((p) => p.doc === doc.id).map((p) => p.n)
          return (
            <li key={s.slug} className="rounded-md border border-slate-200 p-2 dark:border-slate-800">
              {editing === s.slug ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    void rename(s)
                  }}
                  className="flex gap-1"
                >
                  <input className={`${input} min-w-0 flex-1`} value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus dir="auto" aria-label="Subskill name" />
                  <button type="submit" className={button}>
                    Save
                  </button>
                </form>
              ) : (
                <div className="flex items-start gap-2">
                  <span className="min-w-0 flex-1 font-medium" dir="auto">
                    {s.name}
                    {s.parent && <span className="block text-xs font-normal text-slate-500">{s.parent}</span>}
                  </span>
                  <button
                    type="button"
                    className="text-xs text-slate-500 hover:underline"
                    onClick={() => {
                      setEditing(s.slug)
                      setDraft(s.name)
                    }}
                    aria-label={`Rename ${s.name}`}
                  >
                    Rename
                  </button>
                  <button type="button" className="text-xs text-slate-500 hover:underline" onClick={() => void remove(s)} aria-label={`Remove ${s.name}`}>
                    Remove
                  </button>
                </div>
              )}
              <div className="mt-1 flex items-center gap-2">
                <Bar level={s.level} />
                <span className="text-xs text-slate-500">{s.level}/5</span>
              </div>
              {here.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-1">
                  {here.slice(0, 24).map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => onGo(n)}
                      className={`rounded px-1.5 text-xs ${n === page ? 'bg-indigo-600 text-white' : 'bg-slate-100 hover:bg-slate-200 dark:bg-slate-800'}`}
                    >
                      p.{n}
                    </button>
                  ))}
                  {here.length > 24 && <span className="text-xs text-slate-500">+{here.length - 24}</span>}
                </div>
              )}
            </li>
          )
        })}
      </ol>
      {!t.hidden && (
        <div className="flex gap-2">
          <button type="button" className={`${built ? button : primaryButton} flex-1`} disabled={!!busy} onClick={() => void build()}>
            {busy ?? (built ? 'Rebuild from this PDF' : 'Build skill map from this PDF')}
          </button>
          {busy && (
            <button type="button" className={button} onClick={() => ctl.current?.abort()}>
              Stop
            </button>
          )}
        </div>
      )}
      {error && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-md bg-red-50 px-3 py-2 text-red-800 dark:bg-red-500/10 dark:text-red-300">
          <span className="flex-1">{error.message}</span>
          {(error.action === 'try-again' || error.action === 'interrupted' || error.action === 'retry-later') && (
            <button type="button" className={button} onClick={() => void build()}>
              Try again
            </button>
          )}
        </div>
      )}
    </div>
  )
}
