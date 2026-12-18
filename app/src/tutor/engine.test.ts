import { describe, expect, it } from 'vitest'
import {
  addDays,
  cramPlan,
  applyGrade,
  chooseKind,
  defaultFocus,
  DRILLS,
  emptySkill,
  INTERLEAVE_AFTER,
  isAdversarial,
  nextQuestion,
  suggestCram,
  overall,
  targetFor,
  type GradeInfo,
  type HintRung,
  type QuestionInfo,
  type SessionInfo,
  type SkillRef,
  type SkillState,
} from './engine.ts'
import vectors from './engine.vectors.json'

interface Vector {
  name: string
  state?: Partial<SkillState>
  question?: Partial<QuestionInfo>
  grade: GradeInfo
  hint?: number
  today?: string
  expect: { state?: Partial<SkillState>; change?: string; misconception?: string | null }
}

describe('applyGrade (engine.vectors.json)', () => {
  const d = vectors.defaults
  for (const v of vectors.vectors as Vector[]) {
    it(v.name, () => {
      const state = { ...(d.state as SkillState), ...v.state }
      const question = { ...(d.question as QuestionInfo), ...v.question }
      const r = applyGrade(state, question, v.grade, (v.hint ?? d.hint) as HintRung, v.today ?? d.today)
      if (v.expect.state) expect(r.state).toMatchObject(v.expect.state)
      if (v.expect.change) expect(r.change).toBe(v.expect.change)
      if ('misconception' in v.expect) expect(r.misconception).toBe(v.expect.misconception)
    })
  }

  it('never mutates the input state', () => {
    const s: SkillState = { ...emptySkill(), failsByKind: { trace: 1 } }
    applyGrade(s, { kind: 'trace', targetLevel: 1, adversarial: false, isReview: false }, { verdict: 'wrong' }, 0, '2026-12-04')
    expect(s.failsByKind.trace).toBe(1)
  })

  it('follows a whole session: up to 2, a slip, back down, up again', () => {
    let s = emptySkill()
    const ask = (targetLevel: number, verdict: GradeInfo['verdict'], kind = 'trace') =>
      (s = applyGrade(s, { kind, targetLevel, adversarial: false, isReview: false }, { verdict }, 0, '2026-12-04').state)
    ask(1, 'correct', 'define')
    ask(1, 'correct', 'define')
    expect(s.level).toBe(1)
    ask(2, 'correct')
    ask(2, 'correct')
    expect(s.level).toBe(2)
    ask(3, 'wrong', 'fix-bug')
    ask(3, 'wrong', 'fix-bug')
    expect(s.level).toBe(1)
    ask(2, 'correct')
    ask(2, 'correct')
    expect(s.level).toBe(2)
  })
})

describe('targets, overall and dates', () => {
  it('targets level 3, or 4 in exam, interview and cram modes', () => {
    expect([targetFor('course'), targetFor('lab'), targetFor('cram'), targetFor('exam'), targetFor('interview')]).toEqual([3, 3, 4, 4, 4])
  })

  it('computes overall as mean level ÷ 5', () => {
    expect(overall([4, 3, 2, 1, 0, 2])).toBe(40)
    expect(overall([])).toBe(0)
  })

  it('adds days on local dates', () => {
    expect(addDays('2027-02-27', 3)).toBe('2027-03-02')
    expect(addDays('2026-12-04', 14)).toBe('2026-12-18')
  })
})

describe('drills and the next question', () => {
  it('picks drill kinds for the target level, mode favourites first, never twice in a row', () => {
    expect(DRILLS[2]).toContain(chooseKind(2, 'course', 0, null))
    expect(chooseKind(4, 'interview', 0, null)).toBe('write-from-spec')
    expect(chooseKind(2, 'exam', 0, null)).toBe('trace')
    expect(chooseKind(2, 'exam', 0, 'trace')).not.toBe('trace')
    for (let i = 0; i < 8; i++) expect(chooseKind(3, 'course', i, 'fix-bug')).not.toBe('fix-bug')
    expect(isAdversarial(chooseKind(5, 'course', 1, null))).toBe(true)
  })

  const skills: SkillRef[] = [
    { id: 'a', state: { ...emptySkill(), level: 3, review: { intervalIndex: 1, due: '2026-12-10' } } },
    { id: 'b', state: { ...emptySkill(), level: 1 } },
    { id: 'c', state: { ...emptySkill(), level: 0 } },
  ]
  const session = (over: Partial<SessionInfo> = {}): SessionInfo => ({
    mode: 'course',
    today: '2026-12-04',
    sinceInterleave: 0,
    asked: 0,
    lastKind: null,
    withMistakes: new Set(),
    dropped: new Set(),
    ...over,
  })

  it('asks the focus skill at its next level', () => {
    expect(nextQuestion(skills, 'b', session())).toMatchObject({ skillId: 'b', targetLevel: 2, isReview: false })
  })

  it('interleaves an earlier skill every few questions, preferring due reviews, then drops and mistakes, then the lowest', () => {
    const q = nextQuestion(skills, 'b', session({ sinceInterleave: INTERLEAVE_AFTER }))
    expect(q).toMatchObject({ skillId: 'c', isReview: true, targetLevel: 1 })
    expect(nextQuestion(skills, 'b', session({ sinceInterleave: INTERLEAVE_AFTER, withMistakes: new Set(['a']) })).skillId).toBe('a')
    // A due review jumps the queue after at least one focus question.
    const dueSkills = [{ ...skills[0], state: { ...skills[0].state, review: { intervalIndex: 1, due: '2026-12-01' } } }, skills[1], skills[2]]
    expect(nextQuestion(dueSkills, 'b', session({ sinceInterleave: 1 }))).toMatchObject({ skillId: 'a', targetLevel: 3, isReview: true })
    expect(nextQuestion(dueSkills, 'b', session({ sinceInterleave: 0 })).skillId).toBe('b')
  })

  it('focuses by default on the first skill below the target', () => {
    expect(defaultFocus(skills, 'course')).toBe('b')
    expect(defaultFocus(skills, 'exam')).toBe('a')
  })
})

describe('review of the focus skill and cram mode', () => {
  const s = (level: number, over: Partial<SkillState> = {}): SkillState => ({ ...emptySkill(), level, ...over })
  const session = (over: Partial<SessionInfo> = {}): SessionInfo => ({
    mode: 'course',
    today: '2026-12-04',
    sinceInterleave: 0,
    asked: 0,
    lastKind: null,
    withMistakes: new Set(),
    dropped: new Set(),
    ...over,
  })

  it('asks a due focus skill its review question first, at its current level', () => {
    const skills: SkillRef[] = [
      { id: 'a', state: s(3, { review: { intervalIndex: 0, due: '2026-12-04' } }) },
      { id: 'b', state: s(1) },
    ]
    expect(nextQuestion(skills, 'a', session())).toMatchObject({ skillId: 'a', targetLevel: 3, isReview: true })
    const later = [{ ...skills[0], state: s(3, { review: { intervalIndex: 1, due: '2026-12-07' } }) }, skills[1]]
    expect(nextQuestion(later, 'a', session())).toMatchObject({ skillId: 'a', targetLevel: 4, isReview: false })
  })

  it('focuses by default on a skill due for review', () => {
    const skills: SkillRef[] = [
      { id: 'a', state: s(0) },
      { id: 'b', state: s(3, { review: { intervalIndex: 0, due: '2026-12-03' } }) },
    ]
    expect(defaultFocus(skills, 'course', '2026-12-04')).toBe('b')
    expect(defaultFocus(skills, 'course', '2026-12-02')).toBe('a')
    expect(defaultFocus(skills, 'course')).toBe('a')
  })

  it('ranks cram skills by exam weight × gap to level 4 and skips the low-yield half', () => {
    const skills: SkillRef[] = [
      { id: 'tiny', state: s(3), weight: 1 }, // 1 × 1
      { id: 'big', state: s(1), weight: 6 }, // 6 × 3
      { id: 'done', state: s(4), weight: 9 }, // gap 0: skipped
      { id: 'mid', state: s(2), weight: 3 }, // 3 × 2
      { id: 'mistake', state: s(3), weight: 1, openMistakes: 2 }, // 5 × 1
      { id: 'zero', state: s(0), weight: 1 }, // 1 × 4
      { id: 'low', state: s(3), weight: 2 }, // 2 × 1
      { id: 'last', state: s(3), weight: 1 }, // 1 × 1
    ]
    const plan = cramPlan(skills)
    expect(plan.ranked).toEqual(['big', 'mid', 'mistake', 'zero'])
    expect(plan.skipped).toEqual(['tiny', 'done', 'low', 'last'])
    expect(defaultFocus(skills, 'cram')).toBe('big')
    // Few skills: keep at least three.
    expect(cramPlan(skills.slice(0, 3)).ranked).toEqual(['big', 'tiny'])
  })

  it('interleaves only high-yield or due skills in cram mode, with past-paper drills', () => {
    const skills: SkillRef[] = [
      { id: 'big', state: s(1), weight: 6 },
      { id: 'mid', state: s(2), weight: 3 },
      { id: 'zero', state: s(0), weight: 2 },
      { id: 'skip1', state: s(3), weight: 1 },
      { id: 'skip2', state: s(3), weight: 1 },
      { id: 'skip3', state: s(3), weight: 1 },
    ]
    const q = nextQuestion(skills, 'big', session({ mode: 'cram', sinceInterleave: INTERLEAVE_AFTER }))
    expect(['mid', 'zero']).toContain(q.skillId)
    expect(chooseKind(3, 'cram', 0, null)).toBe('fix-bug')
  })

  it('suggests cram mode when the exam is three days away or less', () => {
    expect([3, 0, 4, -1].map((d) => suggestCram('exam', d))).toEqual([true, true, false, false])
    expect(suggestCram('cram', 1)).toBe(false)
    expect(suggestCram('course', null)).toBe(false)
  })
})
