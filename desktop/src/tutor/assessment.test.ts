import { describe, expect, it } from 'vitest'
import { ankiCsv, ankiHtml, flashcardsMarkdown, practiceMarkdown, readStoredAids } from './aids.ts'
import { repo } from '../lib/model.ts'
import { createDevPlatform } from '../platform/devPlatform.ts'
import { memoryKV } from '../platform/kv.ts'
import { applyAssessment, assessmentReport, type AssessedItem } from './assessment.ts'
import {
  assessGradeCall,
  assessQuestionsCall,
  validateAssessGrade,
  validateAssessQuestions,
  validateFlashcards,
  validatePractice,
  type CourseContext,
} from './calls.ts'
import { assessmentPlan, emptySkill, isAdversarial, type SkillRef, type SkillState } from './engine.ts'

const s = (level: number): SkillState => ({ ...emptySkill(), level })
const refs = (levels: number[]): SkillRef[] => levels.map((l, i) => ({ id: `s${i}`, state: s(l) }))

describe('final assessment plan (F-20)', () => {
  it('covers every subskill, at least 6 questions, one level-5 and one visual', () => {
    const plan = assessmentPlan(refs([0, 2, 4]), 'course')
    expect(plan).toHaveLength(6)
    expect(new Set(plan.map((q) => q.skillId))).toEqual(new Set(['s0', 's1', 's2']))
    const top = plan.filter((q) => q.targetLevel === 5 && q.adversarial && isAdversarial(q.kind))
    expect(top.length).toBeGreaterThanOrEqual(1)
    expect(new Set(top.map((q) => q.skillId))).toEqual(new Set(['s2'])) // the strongest skill
    // Even when no skill is near 5, one question is raised to level 5.
    expect(assessmentPlan(refs([0, 0, 1]), 'course').filter((q) => q.targetLevel === 5)).toHaveLength(1)
    expect(plan.filter((q) => q.visual)).toHaveLength(1)
    // The extra questions go to the weakest skills.
    expect(plan.slice(3).map((q) => q.skillId)).toEqual(['s0', 's1', 's2'])
  })

  it('caps at 10 questions, keeping the 10 lowest skills in map order', () => {
    const plan = assessmentPlan(refs([5, 0, 1, 2, 3, 4, 0, 1, 2, 3, 4, 5]), 'exam')
    expect(plan).toHaveLength(10)
    expect(plan.map((q) => q.skillId)).not.toContain('s0')
    expect(plan.map((q) => q.skillId)).not.toContain('s11')
    expect(assessmentPlan([], 'course')).toEqual([])
  })
})

const item = (over: Partial<AssessedItem>): AssessedItem => ({
  skillId: 'rr',
  skillName: 'Round robin',
  kind: 'trace',
  targetLevel: 2,
  adversarial: false,
  question: 'Q',
  answer: 'A',
  verdict: 'correct',
  feedback: 'F',
  misconception: null,
  ...over,
})

describe('assessment results', () => {
  it('applies grades through the engine, scores partial as half, and leaves skipped answers out of leveling', () => {
    const out = applyAssessment(
      { rr: s(1), dl: s(2) },
      [
        item({}),
        item({}),
        item({ skillId: 'dl', skillName: 'Deadlock', targetLevel: 3, verdict: 'partial' }),
        item({ skillId: 'dl', skillName: 'Deadlock', targetLevel: 3, verdict: 'wrong', answer: '' }),
        item({ skillId: 'dl', skillName: 'Deadlock', kind: 'define', targetLevel: 3, verdict: 'wrong', misconception: 'no circular wait needed' }),
      ],
      '2026-12-04',
    )
    expect(out.score).toBe(2.5)
    expect(out.total).toBe(5)
    expect(out.changes).toEqual({ rr: { before: 1, after: 2 }, dl: { before: 2, after: 2 } })
    expect(out.misconceptions.map((m) => m.text)).toEqual(['no circular wait needed'])

    const report = assessmentReport({
      course: { name: 'OS', mode: 'exam', deadline: null },
      items: [item({}), item({}), item({ skillId: 'dl', skillName: 'Deadlock', verdict: 'partial' }), item({ skillId: 'dl', skillName: 'Deadlock', answer: '', verdict: 'wrong' })],
      outcome: { ...out, score: 2.5, total: 4 },
      skills: [
        { slug: 'rr', name: 'Round robin', level: 2, review: null },
        { slug: 'dl', name: 'Deadlock', level: 2, review: null },
      ],
      topGaps: ['Finish times', 'Quantum choice'],
      examEstimate: 'About 60%',
      openMistakes: [],
      today: '2026-12-04',
    })
    expect(report).toContain('Score: 2.5 / 4 (63%)')
    expect(report).toContain('- Round robin: ✓ ✓ · level 1 → 2')
    expect(report).toContain('- Deadlock: ½ – skipped · level 2')
    expect(report).toContain('1. Finish times')
    expect(report).toContain('Exam estimate: About 60%')
    expect(report).toContain('Round robin                 [████░░░░░░]  2/5')
  })
})

const course: CourseContext = { name: 'OS', mode: 'exam', teachingLanguage: 'auto', levels: [] }

describe('assessment and study-aid calls', () => {
  it('asks for every question in plan order and validates the count', () => {
    const spec = assessQuestionsCall(course, [{ skill: 'RR', level: 1, targetLevel: 2, kind: 'trace', adversarial: false, visual: true }], 'material')
    expect(spec).toMatchObject({ cache: false, tier: 'default', fixture: 'assessQuestions' })
    expect(spec.input.at(-1)!.content).toContain('1. Subskill "RR" (level 1/5) · drill: trace')
    expect(spec.input.at(-1)!.content).toContain('include a small visual')
    expect(validateAssessQuestions({ questions: [{ question: 'Q', expected: 'E', rubric: 'R' }] }, 1)).toEqual([{ question: 'Q', expected: 'E', rubric: 'R' }])
    expect(validateAssessQuestions({ questions: [{ question: 'Q' }] }, 1)).toBeNull()
    expect(validateAssessQuestions({ questions: [] }, 1)).toBeNull()
  })

  it('grades all answers in one call, with exam estimates only in exam mode', () => {
    const spec = assessGradeCall(course, [{ skill: 'RR', kind: 'trace', question: 'Q', expected: 'E', rubric: '', answer: '' }])
    expect(spec.input[1].content).toContain('(skipped)')
    expect(spec.input.at(-1)!.content).toContain('"examEstimate": "<markdown')
    expect(assessGradeCall({ ...course, mode: 'course' }, []).input.at(-1)!.content).toContain('"examEstimate": null')
    const g = validateAssessGrade(
      { results: [{ verdict: 'Wrong', misconception: 'm', feedback: 'f' }, { verdict: 'correct', misconception: 'ignored' }], topGaps: ['a', 'b', 'c', 'd'], examEstimate: '' },
      2,
    )
    expect(g).toEqual({
      results: [
        { verdict: 'wrong', misconception: 'm', feedback: 'f' },
        { verdict: 'correct', misconception: null, feedback: '—' },
      ],
      topGaps: ['a', 'b', 'c'],
      examEstimate: null,
    })
    expect(validateAssessGrade({ results: [{ verdict: 'maybe' }] }, 1)).toBeNull()
  })

  it('validates flashcards and practice problems', () => {
    expect(validateFlashcards({ cards: [{ front: 'F', back: 'B', skill: 'S' }, { front: '', back: 'x' }] })).toEqual([{ front: 'F', back: 'B', skill: 'S' }])
    expect(validateFlashcards({ cards: [] })).toBeNull()
    expect(validatePractice({ problems: [{ skill: 'S', level: 9, problem: 'P', answer: 'A' }] })).toEqual([{ skill: 'S', level: 5, problem: 'P', answer: 'A' }])
    expect(validatePractice({ problems: [{ problem: 'P' }] })).toBeNull()
  })
})

describe('study aid exports (F-21)', () => {
  const cards = [
    { front: 'What is "q"?', back: 'The quantum\nin ms', skill: 'Round robin' },
    { front: 'מהו מצב?', back: 'state', skill: 'מצבי תהליך' },
  ]

  it('writes an Anki CSV with quoted fields, <br> line breaks and tags', () => {
    expect(ankiCsv(cards).split('\n')).toEqual([
      '#separator:Comma',
      '#html:true',
      '#tags column:3',
      '"What is ""q""?","The quantum<br>in ms","Round_robin"',
      '"מהו מצב?","state","מצבי_תהליך"',
      '',
    ])
  })

  it('stores each aid and reads it back as it was made', async () => {
    const r = repo((await createDevPlatform({ storeKV: memoryKV(), fileKV: memoryKV(), latencyMs: 0 })).store)
    const fc = validateFlashcards({ cards: [{ front: 'F', back: 'B', skill: 'S' }] })!
    const pr = validatePractice({ problems: [{ skill: 'S', level: 2, problem: 'P', answer: 'A' }] })!
    await r.saveAid({ courseId: 'c', kind: 'flashcards', data: fc, at: 1 })
    await r.saveAid({ courseId: 'c', kind: 'cheatSheet', data: '## Sheet', at: 1 })
    await r.saveAid({ courseId: 'c', kind: 'practice', data: pr, at: 1 })
    const [a, b, c] = await Promise.all([r.getAid('c', 'flashcards'), r.getAid('c', 'cheatSheet'), r.getAid('c', 'practice')])
    expect(readStoredAids(a, b, c)).toEqual({ flashcards: fc, cheatSheet: '## Sheet', practice: pr })
    expect(readStoredAids(null, null, null)).toEqual({ flashcards: null, cheatSheet: null, practice: null })
  })

  it('turns card Markdown into the HTML and math Anki shows', () => {
    expect(ankiHtml('A **time quantum** is `q` ms, *usually* $q > 0$\n$$W = (n-1)q$$ <x>')).toBe(
      'A <b>time quantum</b> is <code>q</code> ms, <i>usually</i> \\(q &gt; 0\\)<br>\\[W = (n-1)q\\] &lt;x&gt;',
    )
  })

  it('writes Markdown for flashcards and practice, with the answer key separate', () => {
    expect(flashcardsMarkdown('OS', cards)).toContain('## 1. What is "q"?\n\nThe quantum\nin ms\n\n_Round robin_')
    const problems = [{ skill: 'RR', level: 2, problem: 'Trace it', answer: 'A 0-2' }]
    expect(practiceMarkdown('OS', problems, false)).toBe('# Practice problems: OS\n\n## 1. RR (level 2)\n\nTrace it\n')
    expect(practiceMarkdown('OS', problems, true)).toContain('# Practice answer key: OS')
    expect(practiceMarkdown('OS', problems, true)).not.toContain('Trace it')
  })
})
