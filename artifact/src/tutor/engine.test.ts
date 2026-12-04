import { describe, expect, it } from 'vitest'
import {
  addDays,
  applyGrade,
  chooseKind,
  defaultFocus,
  DRILLS,
  emptySkill,
  INTERLEAVE_AFTER,
  isAdversarial,
  nextQuestion,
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
  it('targets level 3, or 4 in exam and interview modes', () => {
    expect([targetFor('course'), targetFor('lab'), targetFor('cram'), targetFor('exam'), targetFor('interview')]).toEqual([3, 3, 3, 4, 4])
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
