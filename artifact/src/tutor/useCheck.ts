// Phase 2, "Check understanding" (SPEC.md 6, 7.2 d/e): one question at a time. The
// engine decides what to ask and what the answer does to the level; Claude writes
// the question and grades the answer. Every call starts from a click.
import { useCallback, useEffect, useRef, useState } from 'react'
import { useApp } from '../lib/appContext.ts'
import { localDate } from '../lib/format.ts'
import { timeId, type Course, type Mistake, type Skill, type StudyDoc as DocRecord } from '../lib/model.ts'
import { pageText } from '../pdf/render.ts'
import type { PlatformError } from '../platform/types.ts'
import { gradeCall, questionCall, validateGrade, validateQuestion, type CheckQuestion } from './calls.ts'
import { applyGrade, cramPlan, defaultFocus, isAdversarial, nextQuestion, targetFor, type Change, type HintRung, type QuestionPlan, type SkillRef, type SkillState } from './engine.ts'
import { sessionSummary } from './summary.ts'
import { courseContext, failure, type Failure, type StudyDoc } from './useStudy.ts'

export type CheckPhase = 'idle' | 'loading' | 'question' | 'grading' | 'result'

export interface CheckResult {
  verdict: 'correct' | 'partial' | 'wrong' | 'revealed'
  feedback: string
  change: Change
  levelBefore: number
  levelAfter: number
  misconception: string | null
  /** A revisited misconception this correct answer closed (F-16). */
  cleared: string | null
}

export interface SessionStats {
  answered: number
  correct: number
  partial: number
  /** Level of each skill (by slug) when this session first asked about it. */
  startLevels: Record<string, number>
}

export interface Check {
  available: boolean
  /** Why the Check tab can't run (no course, no skill map). */
  reason: string | null
  skills: Skill[]
  focus: string | null
  setFocus(slug: string): void
  target: number
  phase: CheckPhase
  plan: QuestionPlan | null
  question: CheckQuestion | null
  hintRung: HintRung
  result: CheckResult | null
  answer: string
  error: Failure | null
  mistakes: Mistake[]
  /** Cram mode: high-yield skills in order, and the ones skipped. */
  cram: { ranked: string[]; skipped: string[] } | null
  stats: SessionStats
  /** The copyable session-end summary, while it is shown. */
  summary: string | null
  endSession(): void
  closeSummary(): void
  /** Focus a skill and ask its next question (one click, e.g. from the Review screen). */
  start(slug: string): void
  next(focusOverride?: string): void
  hint(): void
  reveal(): void
  skip(): void
  submit(answer: string): void
  stop(): void
  closeMistake(m: Mistake): void
}

const toState = (s: Skill): SkillState => ({
  level: s.level,
  streak: s.streak,
  adversarialInStreak: s.adversarialInStreak,
  failsByKind: s.failsByKind,
  review: s.review,
})

const CANCELLED: PlatformError = { code: 'cancelled', message: 'cancelled' }

export function useCheck(
  study: StudyDoc,
  course: Course | null,
  doc: DocRecord | null,
  skills: Skill[],
  setSkills: (s: Skill[]) => void,
  page: number,
): Check {
  const { repo, tutor } = useApp()
  const [focus, setFocus] = useState<string | null>(null)
  const [phase, setPhase] = useState<CheckPhase>('idle')
  const [plan, setPlan] = useState<QuestionPlan | null>(null)
  const [question, setQuestion] = useState<CheckQuestion | null>(null)
  const [hintRung, setHintRung] = useState<HintRung>(0)
  const [result, setResult] = useState<CheckResult | null>(null)
  const [answer, setAnswer] = useState('')
  const [error, setError] = useState<Failure | null>(null)
  const [mistakes, setMistakes] = useState<Mistake[]>([])
  const [stats, setStats] = useState<SessionStats>({ answered: 0, correct: 0, partial: 0, startLevels: {} })
  const [summary, setSummary] = useState<string | null>(null)
  /** The misconception the current question revisits. */
  const revisit = useRef<Mistake | null>(null)
  const session = useRef({
    sinceInterleave: 0,
    asked: 0,
    lastKind: null as string | null,
    askedBySkill: {} as Record<string, string[]>,
    /** After a miss: ask a fresh question of the same kind on the same skill (skill: Phase 2, step 4). */
    retry: null as { skill: string; kind: string } | null,
  })
  const ctl = useRef<AbortController | null>(null)
  useEffect(() => () => ctl.current?.abort(), [])

  const courseId = course?.id ?? null
  useEffect(() => {
    if (!courseId) return
    let alive = true
    repo.listMistakes(courseId).then(
      (m) => alive && setMistakes(m.sort((a, b) => b.at - a.at)),
      () => undefined,
    )
    return () => {
      alive = false
    }
  }, [courseId, repo])

  const mode = course?.mode ?? 'course'
  const openBySkill = (slug: string) => mistakes.filter((m) => m.open && m.skillSlug === slug)
  const refs: SkillRef[] = skills.map((s) => ({ id: s.slug, state: toState(s), weight: s.pages.length, openMistakes: openBySkill(s.slug).length }))
  const effectiveFocus = focus && skills.some((s) => s.slug === focus) ? focus : defaultFocus(refs, mode, localDate())
  const cram = mode === 'cram' ? cramPlan(refs) : null
  const reason = !course || !doc ? 'Add this document to a course to practise with check questions.' : skills.length === 0 ? 'Build the skill map first (Skills tab): check questions are per subskill.' : null

  const next = useCallback((focusOverride?: string) => {
    const focusId = focusOverride && skills.some((k) => k.slug === focusOverride) ? focusOverride : effectiveFocus
    if (reason || !focusId || !course || !doc) return
    const c = new AbortController()
    ctl.current?.abort()
    ctl.current = c
    const s = session.current
    const p = nextQuestion(refs, focusId, {
      mode,
      today: localDate(),
      sinceInterleave: s.sinceInterleave,
      asked: s.asked,
      lastKind: s.lastKind,
      withMistakes: new Set(mistakes.filter((m) => m.open).map((m) => m.skillSlug)),
      dropped: new Set(skills.filter((k) => k.level < k.peakLevel).map((k) => k.slug)),
    })
    if (s.retry && s.retry.skill === p.skillId && !p.isReview) {
      p.kind = s.retry.kind
      p.adversarial = isAdversarial(p.kind)
    }
    s.retry = null
    const skill = skills.find((k) => k.slug === p.skillId)!
    // Revisit the oldest open misconception on this skill (F-16).
    revisit.current = [...mistakes].filter((m) => m.open && m.skillSlug === skill.slug).sort((a, b) => a.at - b.at)[0] ?? null
    setSummary(null)
    setPlan(p)
    setQuestion(null)
    setResult(null)
    setError(null)
    setAnswer('')
    setHintRung(0)
    setPhase('loading')
    void (async () => {
      try {
        const nums = skill.pages.filter((r) => r.doc === doc.id).map((r) => r.n).slice(0, 4)
        const pagesHere = nums.length ? nums : [page]
        const texts = await Promise.all(pagesHere.map(async (n): Promise<[number, string]> => [n, await pageText(study.pdf, n).catch(() => '')]))
        if (c.signal.aborted) throw CANCELLED
        const spec = questionCall(courseContext(study, pagesHere[0]), {
          skill: skill.name,
          level: skill.level,
          targetLevel: p.targetLevel,
          kind: p.kind,
          adversarial: p.adversarial,
          isReview: p.isReview,
          pages: texts,
          docName: doc.filename,
          asked: s.askedBySkill[skill.slug] ?? [],
          misconceptions: mistakes.filter((m) => m.open && m.skillSlug === skill.slug).map((m) => m.misconception),
          revisit: revisit.current?.misconception ?? null,
        })
        const q = validateQuestion(await tutor.runJson(spec, { signal: c.signal }))
        if (!q) throw { code: 'invalid_json', message: 'question reply had the wrong shape' } satisfies PlatformError
        s.askedBySkill[skill.slug] = [...(s.askedBySkill[skill.slug] ?? []), q.question].slice(-6)
        setQuestion(q)
        setPhase('question')
      } catch (e) {
        const f = failure(e)
        setPhase('idle')
        if (f.action !== 'idle') setError(f)
      }
    })()
  }, [reason, effectiveFocus, course, doc, refs, mode, mistakes, skills, page, study, tutor])

  /** Apply an outcome through the engine and save the skill, the attempt and any misconception. */
  const record = useCallback(
    async (verdict: CheckResult['verdict'], feedback: string, misconception: string | null, given: string) => {
      if (!plan || !question || !course || !doc) return
      const skill = skills.find((k) => k.slug === plan.skillId)
      if (!skill) return
      const today = localDate()
      const r = applyGrade(toState(skill), { kind: plan.kind, targetLevel: plan.targetLevel, adversarial: plan.adversarial, isReview: plan.isReview }, { verdict, misconception }, hintRung, today)
      const updated: Skill = { ...skill, ...r.state, peakLevel: Math.max(skill.peakLevel, r.state.level), updatedAt: Date.now() }
      const nextSkills = skills.map((k) => (k.slug === skill.slug ? updated : k))
      setSkills(nextSkills)
      const s = session.current
      s.asked += 1
      s.lastKind = plan.kind
      s.sinceInterleave = plan.isReview ? 0 : s.sinceInterleave + 1
      s.retry = verdict === 'correct' ? null : { skill: skill.slug, kind: plan.kind }
      setStats((st) => ({
        answered: st.answered + 1,
        correct: st.correct + (verdict === 'correct' ? 1 : 0),
        partial: st.partial + (verdict === 'partial' ? 1 : 0),
        startLevels: skill.slug in st.startLevels ? st.startLevels : { ...st.startLevels, [skill.slug]: skill.level },
      }))
      // A correct answer to a question that revisited a misconception closes it.
      const rv = revisit.current
      const cleared = verdict === 'correct' && rv && rv.skillSlug === skill.slug && rv.open ? rv : null
      revisit.current = null
      setResult({ verdict, feedback, change: r.change, levelBefore: skill.level, levelAfter: r.state.level, misconception: r.misconception, cleared: cleared?.misconception ?? null })
      setPhase('result')
      if (cleared) {
        const closed = { ...cleared, open: false }
        setMistakes((ms) => ms.map((x) => (x.id === closed.id ? closed : x)))
        await repo.saveMistake(closed).catch(() => undefined)
      }
      const at = Date.now()
      await repo.saveSkill(updated, nextSkills.indexOf(updated)).catch(() => undefined)
      await repo
        .saveAttempt({
          id: timeId(at),
          courseId: course.id,
          skillSlug: skill.slug,
          question: question.question,
          kind: plan.kind,
          targetLevel: plan.targetLevel,
          isReview: plan.isReview,
          answer: given,
          verdict,
          hintRung,
          feedback,
          levelBefore: skill.level,
          levelAfter: r.state.level,
          at,
        })
        .catch(() => undefined)
      const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
      const alreadyOpen = r.misconception && mistakes.some((m) => m.open && m.skillSlug === skill.slug && same(m.misconception, r.misconception!))
      if (r.misconception && !alreadyOpen) {
        const m: Mistake = {
          id: timeId(at),
          courseId: course.id,
          skillSlug: skill.slug,
          question: question.question,
          answer: given,
          misconception: r.misconception,
          pages: skill.pages.filter((p) => p.doc === doc.id).slice(0, 6),
          open: true,
          at,
        }
        setMistakes((ms) => [m, ...ms])
        await repo.saveMistake(m).catch(() => undefined)
      }
    },
    [plan, question, course, doc, skills, hintRung, setSkills, repo, mistakes],
  )

  const submit = useCallback(
    (given: string) => {
      if (!plan || !question || !given.trim()) return
      const skill = skills.find((k) => k.slug === plan.skillId)
      if (!skill) return
      setAnswer(given)
      setError(null)
      setPhase('grading')
      const c = new AbortController()
      ctl.current = c
      void (async () => {
        try {
          const spec = gradeCall(courseContext(study, page), {
            skill: skill.name,
            kind: plan.kind,
            question: question.question,
            expected: question.expected,
            rubric: question.rubric,
            answer: given,
            hintsUsed: hintRung,
          })
          const g = validateGrade(await tutor.runJson(spec, { signal: c.signal }))
          if (!g) throw { code: 'invalid_json', message: 'grade reply had the wrong shape' } satisfies PlatformError
          await record(g.verdict, g.feedback, g.misconception, given)
        } catch (e) {
          const f = failure(e)
          setPhase('question') // keep the answer; the user can submit again
          if (f.action !== 'idle') setError(f)
        }
      })()
    },
    [plan, question, skills, study, page, hintRung, tutor, record],
  )

  return {
    available: !reason,
    reason,
    skills,
    focus: effectiveFocus,
    setFocus,
    target: targetFor(mode),
    phase,
    plan,
    question,
    hintRung,
    result,
    answer,
    error,
    mistakes,
    cram,
    stats,
    summary,
    endSession: () => {
      if (!course) return
      ctl.current?.abort()
      const names = new Map(skills.map((k) => [k.slug, k.name]))
      setSummary(
        sessionSummary({
          course: { name: course.name, mode, deadline: course.deadline },
          skills: skills.map((k) => ({ slug: k.slug, name: k.name, level: k.level, review: k.review })),
          startLevels: stats.startLevels,
          answered: stats.answered,
          correct: stats.correct,
          partial: stats.partial,
          openMistakes: mistakes.filter((m) => m.open).map((m) => ({ skill: names.get(m.skillSlug) ?? m.skillSlug, misconception: m.misconception })),
          nextFocus: defaultFocus(refs, mode, localDate()),
          today: localDate(),
        }),
      )
      setPhase('idle')
      setQuestion(null)
      setPlan(null)
    },
    closeSummary: () => setSummary(null),
    start: (slug) => {
      setFocus(slug)
      next(slug)
    },
    next,
    hint: () => setHintRung((h) => (Math.min(3, h + 1) as HintRung)),
    reveal: () => {
      setHintRung(4)
      void record('revealed', 'Here is the model answer. Next comes a fresh question of the same kind.', null, '')
    },
    skip: () => {
      setPhase('idle')
      setQuestion(null)
      setPlan(null)
    },
    submit,
    stop: () => {
      ctl.current?.abort()
    },
    closeMistake: (m) => {
      const closed = { ...m, open: false }
      setMistakes((ms) => ms.map((x) => (x.id === m.id ? closed : x)))
      void repo.saveMistake(closed).catch(() => undefined)
    },
  }
}
