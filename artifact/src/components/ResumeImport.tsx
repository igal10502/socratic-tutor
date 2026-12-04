// "Continue from a Claude chat" (F-26): paste a RESUME block, see what it changes,
// then import it into this course.
import { useState } from 'react'
import { useApp } from '../lib/appContext.ts'
import { localDate } from '../lib/format.ts'
import { timeId, type Course, type Mistake, type Skill } from '../lib/model.ts'
import { parseResume, planResumeImport, type ResumePlan } from '../tutor/resume.ts'
import { button, input, primaryButton } from './Layout.tsx'

interface Props {
  course: Course
  skills: Skill[]
  openMistakes: Mistake[]
  onDone: () => void
}

export function ResumeImport({ course, skills, openMistakes, onDone }: Props) {
  const { repo } = useApp()
  const [text, setText] = useState('')
  const [plan, setPlan] = useState<ResumePlan | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const read = () => {
    const block = parseResume(text)
    if (!block) {
      setPlan(null)
      setNote('No RESUME block found. It starts with a line "RESUME socratic-tutor".')
      return
    }
    if (!block.levels.length) {
      setPlan(null)
      setNote('The block has no "Levels:" line, so there is nothing to import.')
      return
    }
    setNote(null)
    setPlan(planResumeImport(block, course.id, skills, openMistakes, localDate(), Date.now()))
  }

  const apply = async () => {
    if (!plan) return
    setBusy(true)
    try {
      for (const [i, s] of plan.skills.entries()) if (plan.changed.includes(s.slug)) await repo.saveSkill(s, i)
      const now = Date.now()
      for (const [i, m] of plan.mistakes.entries()) {
        const skill = plan.skills.find((s) => s.slug === m.slug)
        await repo.saveMistake({ id: timeId(now + i), courseId: course.id, skillSlug: m.slug, question: '(from a chat session)', answer: '', misconception: m.text, pages: skill?.pages.slice(0, 6) ?? [], open: true, at: now })
      }
      const patch = { ...(plan.course.mode ? { mode: plan.course.mode } : {}), ...(plan.course.deadline ? { deadline: plan.course.deadline } : {}) }
      if (Object.keys(patch).length) await repo.saveCourse({ ...course, ...patch })
      setPlan(null)
      setText('')
      setNote(`Imported. ${plan.confirm.length ? 'A quick review is due today to confirm the levels still hold.' : ''}`)
      onDone()
    } catch {
      setNote('The import could not be saved. Try again.')
    } finally {
      setBusy(false)
    }
  }

  const name = (slug: string) => plan?.skills.find((s) => s.slug === slug)?.name ?? slug
  return (
    <details className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
      <summary className="cursor-pointer font-semibold">Continue from a Claude chat</summary>
      <div className="mt-3 flex flex-col gap-3 text-sm">
        <p className="text-slate-600 dark:text-slate-300">
          Paste the RESUME block a socratic-tutor chat printed at the end of a session. Its levels, review dates and open misconceptions come into this
          course. The End session summary in the Check tab prints the same block, to carry on in a chat.
        </p>
        <textarea
          className={`${input} min-h-32 font-mono text-[12px]`}
          placeholder={'RESUME socratic-tutor\nTopic: … | Mode: … | Stack: … | Deadline: …\nLevels: Subskill A=4, Subskill B=3\n…'}
          aria-label="RESUME block"
          dir="auto"
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            setPlan(null)
          }}
        />
        <div>
          <button type="button" className={button} disabled={!text.trim()} onClick={read}>
            Read it
          </button>
        </div>
        {note && <p className="text-slate-600 dark:text-slate-300">{note}</p>}
        {plan && (
          <section aria-label="Import preview" className="flex flex-col gap-2">
            <h3 className="font-semibold">This import will:</h3>
            <ul className="list-disc space-y-1 ps-5">
              {plan.rows.map((r) => (
                <li key={r.name} dir="auto">
                  {r.from === null ? `add “${r.name}” at level ${r.to}` : r.from === r.to ? `keep “${r.name}” at level ${r.to}` : `set “${r.name}” from level ${r.from} to ${r.to}`}
                </li>
              ))}
              {plan.mistakes.map((m) => (
                <li key={m.text} dir="auto">
                  log the misconception “{m.text}” on {name(m.slug)}
                </li>
              ))}
              {plan.confirm.length > 0 && <li>make {plan.confirm.map(name).join(' and ')} due for a quick review today, to confirm the levels</li>}
              {plan.course.mode && plan.course.mode !== course.mode && <li>switch the course to {plan.course.mode} mode</li>}
              {plan.course.deadline && plan.course.deadline !== course.deadline && <li>set the exam date to {plan.course.deadline}</li>}
            </ul>
            {plan.rows.some((r) => r.from === null) && <p className="text-xs text-slate-500">New subskills have no pages yet: build the skill map from a document to link them.</p>}
            <div className="flex gap-2">
              <button type="button" className={primaryButton} disabled={busy} onClick={() => void apply()}>
                Import
              </button>
              <button type="button" className={button} onClick={() => setPlan(null)}>
                Cancel
              </button>
            </div>
          </section>
        )}
      </div>
    </details>
  )
}
