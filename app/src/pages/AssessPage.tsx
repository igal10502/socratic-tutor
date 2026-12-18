// Final assessment (#assess-<courseId>, F-20; skill: "Final assessment"): 6-10 mixed
// questions over every subskill, one at a time, no hints, graded together at the
// end. Two Claude calls: one writes the questions, one grades the answers. Levels
// change through the engine, as for any check answer.
import { useRef, useState } from 'react'
import { CopyBox } from '../components/CopyBox.tsx'
import { button, Crumb, input, LoadError, Page, primaryButton, TopBar, UsageNote } from '../components/Layout.tsx'
import { Markdown } from '../components/Markdown.tsx'
import { useApp } from '../lib/appContext.ts'
import { localDate } from '../lib/format.ts'
import { useLoad } from '../lib/load.ts'
import { timeId, type Mistake, type Skill } from '../lib/model.ts'
import { routeHash } from '../lib/router.ts'
import type { PlatformError } from '../platform/types.ts'
import { applyAssessment, assessmentReport, type AssessedItem } from '../tutor/assessment.ts'
import { assessGradeCall, assessQuestionsCall, validateAssessGrade, validateAssessQuestions, type AssessQuestion } from '../tutor/calls.ts'
import { assessmentPlan, type AssessmentItem, type SkillState } from '../tutor/engine.ts'
import { ctxFor, loadCourseMaterial, materialText } from '../tutor/material.ts'
import { failure, type Failure } from '../tutor/useStudy.ts'

type Phase = 'intro' | 'preparing' | 'answering' | 'grading' | 'report'

const toState = (s: Skill): SkillState => ({ level: s.level, streak: s.streak, adversarialInStreak: s.adversarialInStreak, failsByKind: s.failsByKind, review: s.review })

export default function AssessPage({ courseId }: { courseId: string }) {
  const { platform, repo, tutor } = useApp()
  const loaded = useLoad(`assess-${courseId}`, async () => {
    const [course, skills, docs, mistakes, past] = await Promise.all([
      repo.getCourse(courseId),
      repo.listSkills(courseId),
      repo.listDocs(courseId),
      repo.listMistakes(courseId),
      repo.listAssessments(courseId).catch(() => []),
    ])
    return { course, skills, docs, mistakes, past }
  })
  const [phase, setPhase] = useState<Phase>('intro')
  const [status, setStatus] = useState('')
  const [plan, setPlan] = useState<AssessmentItem[]>([])
  const [questions, setQuestions] = useState<AssessQuestion[]>([])
  const [answers, setAnswers] = useState<string[]>([])
  const [at, setAt] = useState(0)
  const [error, setError] = useState<Failure | null>(null)
  const [result, setResult] = useState<{ items: AssessedItem[]; report: string; score: number; total: number; examEstimate: string | null; topGaps: string[] } | null>(null)
  const [pastShown, setPastShown] = useState<string | null>(null)
  const ctl = useRef<AbortController | null>(null)

  if (loaded.error)
    return (
      <Page>
        <TopBar />
        <LoadError message={loaded.error} onRetry={loaded.reload} />
      </Page>
    )
  const data = loaded.data
  const course = data?.course ?? null
  const skills = data?.skills ?? []
  const skillName = (id: string) => skills.find((s) => s.slug === id)?.name ?? id
  const tutorReason = !platform.capabilities.sample.available ? platform.capabilities.sample.reason : null

  const start = async () => {
    if (!course || !data) return
    const c = new AbortController()
    ctl.current = c
    setError(null)
    setPhase('preparing')
    try {
      const items = assessmentPlan(
        skills.map((s) => ({ id: s.slug, state: toState(s) })),
        course.mode,
      )
      setStatus('Reading the course material…')
      const material = await loadCourseMaterial({ platform, repo }, skills, data.docs, { signal: c.signal })
      setStatus(`Writing ${items.length} questions…`)
      const raw = await tutor.runJson(
        assessQuestionsCall(
          ctxFor(course, skills),
          items.map((q) => ({ skill: skillName(q.skillId), level: skills.find((s) => s.slug === q.skillId)!.level, targetLevel: q.targetLevel, kind: q.kind, adversarial: q.adversarial, visual: q.visual })),
          materialText(material),
        ),
        { signal: c.signal },
      )
      const qs = validateAssessQuestions(raw, items.length)
      if (!qs) throw { code: 'invalid_json', message: 'assessment questions had the wrong shape' } satisfies PlatformError
      setPlan(items)
      setQuestions(qs)
      setAnswers(items.map(() => ''))
      setAt(0)
      setPhase('answering')
    } catch (e) {
      const f = failure(e)
      setPhase('intro')
      if (f.action !== 'idle') setError(f)
    }
  }

  const grade = async () => {
    if (!course || !data) return
    const c = new AbortController()
    ctl.current = c
    setError(null)
    setPhase('grading')
    try {
      const raw = await tutor.runJson(
        assessGradeCall(
          ctxFor(course, skills),
          plan.map((q, i) => ({ skill: skillName(q.skillId), kind: q.kind, question: questions[i].question, expected: questions[i].expected, rubric: questions[i].rubric, answer: answers[i] })),
        ),
        { signal: c.signal },
      )
      const g = validateAssessGrade(raw, plan.length)
      if (!g) throw { code: 'invalid_json', message: 'assessment grades had the wrong shape' } satisfies PlatformError
      const today = localDate()
      const items: AssessedItem[] = plan.map((q, i) => ({
        skillId: q.skillId,
        skillName: skillName(q.skillId),
        kind: q.kind,
        targetLevel: q.targetLevel,
        adversarial: q.adversarial,
        question: questions[i].question,
        answer: answers[i],
        verdict: answers[i].trim() ? g.results[i].verdict : 'wrong',
        feedback: answers[i].trim() ? g.results[i].feedback : 'Skipped.',
        misconception: answers[i].trim() ? g.results[i].misconception : null,
      }))
      const outcome = applyAssessment(Object.fromEntries(skills.map((s) => [s.slug, toState(s)])), items, today)
      const now = Date.now()
      // Save: skills that changed, every attempt, new misconceptions, the record.
      const updated = skills.map((s) => {
        const st = outcome.states[s.slug]
        return outcome.changes[s.slug] && st ? { ...s, ...st, peakLevel: Math.max(s.peakLevel, st.level), updatedAt: now } : s
      })
      for (const [i, s] of updated.entries()) if (s !== skills[i]) await repo.saveSkill(s, i).catch(() => undefined)
      for (const [i, it] of items.entries()) {
        const ch = outcome.changes[it.skillId]
        await repo
          .saveAttempt({
            id: timeId(now + i),
            courseId,
            skillSlug: it.skillId,
            question: it.question,
            kind: it.kind,
            targetLevel: it.targetLevel,
            isReview: false,
            answer: it.answer,
            verdict: it.answer.trim() ? it.verdict : 'skipped',
            hintRung: 0,
            feedback: it.feedback,
            levelBefore: ch?.before ?? 0,
            levelAfter: ch?.after ?? 0,
            at: now + i,
          })
          .catch(() => undefined)
      }
      const open = data.mistakes.filter((m) => m.open)
      const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
      const added: Mistake[] = []
      for (const [i, m] of outcome.misconceptions.entries()) {
        if ([...open, ...added].some((o) => o.skillSlug === m.skillId && same(o.misconception, m.text))) continue
        const skill = skills.find((s) => s.slug === m.skillId)
        const mistake: Mistake = { id: timeId(now + 100 + i), courseId, skillSlug: m.skillId, question: m.question, answer: m.answer, misconception: m.text, pages: skill?.pages.slice(0, 6) ?? [], open: true, at: now }
        added.push(mistake)
        await repo.saveMistake(mistake).catch(() => undefined)
      }
      const names = new Map(skills.map((s) => [s.slug, s.name]))
      const report = assessmentReport({
        course,
        items,
        outcome,
        skills: updated.map((s) => ({ slug: s.slug, name: s.name, level: s.level, review: s.review })),
        topGaps: g.topGaps,
        examEstimate: g.examEstimate,
        openMistakes: [...open, ...added].map((m) => ({ skill: names.get(m.skillSlug) ?? m.skillSlug, misconception: m.misconception })),
        today,
      })
      await repo.saveAssessment({ id: timeId(now), courseId, score: outcome.score, total: outcome.total, topGaps: g.topGaps, report, at: now }).catch(() => undefined)
      setResult({ items, report, score: outcome.score, total: outcome.total, examEstimate: g.examEstimate, topGaps: g.topGaps })
      setPhase('report')
    } catch (e) {
      const f = failure(e)
      setPhase('answering')
      setAt(plan.length - 1)
      if (f.action !== 'idle') setError(f)
    }
  }

  const q = questions[at]
  const item = plan[at]
  const last = at === plan.length - 1

  return (
    <Page>
      <TopBar>
        {course && <Crumb to={routeHash({ name: 'course', id: course.id })}>{course.name}</Crumb>}
        <Crumb>Final assessment</Crumb>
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
        {course && phase === 'intro' && (
          <section className="flex flex-col gap-4">
            <h1 className="text-2xl font-semibold tracking-tight">Final assessment</h1>
            {skills.length === 0 ? (
              <p className="text-slate-600 dark:text-slate-300">Build a skill map first: open a document and use Build skill map in its Skills tab.</p>
            ) : (
              <>
                <p className="text-slate-600 dark:text-slate-300">
                  {assessmentPlan(skills.map((s) => ({ id: s.slug, state: toState(s) })), course.mode).length} mixed questions covering{' '}
                  {Math.min(skills.length, 10)} subskills, one at a time, with no hints. At least one is level-5 tricky and one asks you to read a
                  visual. Everything is graded together at the end, and the levels change as they would in the Check tab. It takes two Claude calls.
                </p>
                {tutorReason && <p className="text-sm text-amber-700 dark:text-amber-400">{tutorReason}</p>}
                <div>
                  <button type="button" className={primaryButton} disabled={!!tutorReason} onClick={() => void start()}>
                    Start the assessment
                  </button>
                </div>
              </>
            )}
            {error && <ErrorBox f={error} onRetry={() => void start()} />}
            {data!.past.length > 0 && (
              <section aria-label="Earlier assessments" className="mt-4 border-t border-slate-200 pt-4 dark:border-slate-800">
                <h2 className="mb-2 font-semibold">Earlier assessments</h2>
                <ul className="flex flex-col gap-2 text-sm">
                  {data!.past.map((p) => (
                    <li key={p.id} className="flex flex-col gap-2">
                      <span className="flex flex-wrap items-center gap-3">
                        <span>
                          {new Date(p.at).toLocaleDateString()} · {p.score} / {p.total} ({p.total ? Math.round((p.score / p.total) * 100) : 0}%)
                        </span>
                        <button type="button" className="text-indigo-600 hover:underline dark:text-indigo-400" onClick={() => setPastShown(pastShown === p.id ? null : p.id)}>
                          {pastShown === p.id ? 'Hide report' : 'Show report'}
                        </button>
                      </span>
                      {pastShown === p.id && <CopyBox text={p.report} label="Copy report" rows={14} />}
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </section>
        )}

        {phase === 'preparing' && <Waiting label={status} onStop={() => ctl.current?.abort()} />}

        {(phase === 'answering' || phase === 'grading') && q && item && (
          <section aria-label="Question" className="flex flex-col gap-4">
            <div className="flex items-center gap-3">
              <span className="text-sm font-medium">
                Question {at + 1} of {plan.length}
              </span>
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                <div className="h-full bg-indigo-500" style={{ width: `${((at + 1) / plan.length) * 100}%` }} />
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5 text-xs">
              <span className="rounded-full bg-slate-100 px-2 py-0.5 dark:bg-slate-800" dir="auto">
                {skillName(item.skillId)}
              </span>
              <span className="rounded-full bg-slate-100 px-2 py-0.5 dark:bg-slate-800">level {item.targetLevel}</span>
              {item.adversarial && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-amber-900 dark:bg-amber-500/20 dark:text-amber-200">tricky</span>}
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <Markdown text={q.question} />
            </div>
            <textarea
              className={`${input} min-h-36 font-mono text-[13px]`}
              placeholder="Your answer…"
              aria-label="Your answer"
              dir="auto"
              value={answers[at] ?? ''}
              disabled={phase === 'grading'}
              onChange={(e) => setAnswers((a) => a.map((x, i) => (i === at ? e.target.value : x)))}
            />
            {phase === 'grading' ? (
              <Waiting label={`Grading ${plan.length} answers…`} onStop={() => ctl.current?.abort()} />
            ) : (
              <div className="flex flex-wrap gap-2">
                <button type="button" className={button} disabled={at === 0} onClick={() => setAt(at - 1)}>
                  Back
                </button>
                {!last && (
                  <button type="button" className={primaryButton} onClick={() => setAt(at + 1)}>
                    {answers[at]?.trim() ? 'Next' : 'Skip'}
                  </button>
                )}
                {last && (
                  <button type="button" className={primaryButton} onClick={() => void grade()}>
                    Finish and grade
                  </button>
                )}
                <span className="ms-auto self-center text-xs text-slate-500">{answers.filter((a) => a.trim()).length} answered · leaving this page loses the answers</span>
              </div>
            )}
            {error && <ErrorBox f={error} onRetry={() => void grade()} />}
          </section>
        )}

        {phase === 'report' && result && course && (
          <section aria-label="Assessment report" className="flex flex-col gap-5">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight">
                {result.score} / {result.total}{' '}
                <span className="text-slate-500">({result.total ? Math.round((result.score / result.total) * 100) : 0}%)</span>
              </h1>
              <p className="text-sm text-slate-500">Final assessment · {course.name}</p>
            </div>
            {result.topGaps.length > 0 && (
              <section aria-label="Top gaps">
                <h2 className="mb-2 font-semibold">Top gaps</h2>
                <ol className="list-decimal space-y-1 ps-5" dir="auto">
                  {result.topGaps.map((g, i) => (
                    <li key={i}>{g}</li>
                  ))}
                </ol>
              </section>
            )}
            {result.examEstimate && (
              <section aria-label="Exam estimate">
                <h2 className="mb-2 font-semibold">Exam estimate</h2>
                <Markdown text={result.examEstimate} />
              </section>
            )}
            <section aria-label="Answers">
              <h2 className="mb-2 font-semibold">Question by question</h2>
              <ol className="flex flex-col gap-2">
                {result.items.map((it, i) => (
                  <li key={i} className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                    <details>
                      <summary className="cursor-pointer">
                        <span className={it.verdict === 'correct' ? 'text-emerald-700 dark:text-emerald-400' : it.verdict === 'partial' ? 'text-amber-700 dark:text-amber-400' : 'text-red-700 dark:text-red-400'}>
                          {it.answer.trim() ? { correct: 'Correct', partial: 'Partly right', wrong: 'Not quite' }[it.verdict] : 'Skipped'}
                        </span>{' '}
                        · {i + 1}. <span dir="auto">{it.skillName}</span>
                      </summary>
                      <div className="mt-2 flex flex-col gap-2 text-sm">
                        <Markdown text={it.question} />
                        {it.answer.trim() && (
                          <blockquote className="border-s-2 border-slate-300 ps-2 font-mono text-[13px] whitespace-pre-wrap dark:border-slate-700" dir="auto">
                            {it.answer}
                          </blockquote>
                        )}
                        <Markdown text={it.feedback} />
                        <details className="rounded border border-slate-200 p-2 dark:border-slate-800">
                          <summary className="cursor-pointer text-xs font-semibold text-slate-500">Model answer</summary>
                          <Markdown text={questions[i]?.expected ?? ''} />
                        </details>
                      </div>
                    </details>
                  </li>
                ))}
              </ol>
            </section>
            <section aria-label="Report">
              <h2 className="mb-2 font-semibold">Report and updated skill map</h2>
              <CopyBox text={result.report} label="Copy report" rows={16} />
            </section>
            <div className="flex flex-wrap gap-2">
              <a className={button} href={routeHash({ name: 'course', id: course.id })}>
                Back to the course
              </a>
              <a className={button} href={routeHash({ name: 'aids', id: course.id })}>
                Make study aids
              </a>
              <a className={button} href="#review">
                Review
              </a>
            </div>
          </section>
        )}
      </main>
    </Page>
  )
}

function Waiting({ label, onStop }: { label: string; onStop: () => void }) {
  return (
    <div className="flex items-center gap-3 text-sm text-slate-500" role="status">
      <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-indigo-500" />
      <span className="flex-1">{label}</span>
      <button type="button" className={button} onClick={onStop}>
        Stop
      </button>
    </div>
  )
}

function ErrorBox({ f, onRetry }: { f: Failure; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-500/10 dark:text-red-300">
      <span className="min-w-0 flex-1">{f.message}</span>
      {f.action !== 'hide-tutor' && (
        <button type="button" className={button} onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  )
}
