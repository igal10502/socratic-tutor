import { describe, expect, it } from 'vitest'
import { skillSlug, type Skill } from '../lib/model.ts'
import {
  appRules,
  chatCall,
  citedPages,
  explainCall,
  gradeCall,
  instructionsTurn,
  pageContextText,
  skillMapCall,
  questionCall,
  validateGrade,
  validateQuestion,
  validateSkillMap,
  validateVision,
  visionCall,
  type CourseContext,
  type PageContext,
} from './calls.ts'
import { SKILL_TEXT } from './skill.ts'
import { mergeSkills, overallPercent, skillsForPage } from './skills.ts'

const course: CourseContext = { name: 'OS', mode: 'exam', teachingLanguage: 'auto', levels: [{ name: 'Round robin', level: 2 }] }
const page: PageContext = { docName: 'L5.pdf', page: 3, pageCount: 40, text: 'Round robin gives each process a quantum.' }

describe('prompt assembly (SPEC.md 7.1)', () => {
  it('leads every call with the skill text and the App rules', () => {
    const first = instructionsTurn(course)
    expect(first.startsWith(SKILL_TEXT.trim())).toBe(true)
    expect(first).toContain("Don't print the skill map or decide levels.")
    expect(first).toContain('When asked for JSON, reply with only that JSON.')
    expect(first).toContain('Cite pages as [p.N].')
    expect(first).toContain('fenced `mermaid` blocks')
    expect(first).toContain('Mode: exam')
    expect(first).toContain('- Round robin: 2/5')
    for (const spec of [
      visionCall(course, page),
      explainCall(course, page, { kind: 'page' }, { withImages: true }),
      chatCall(course, page, 'quantum', [], 'why?'),
    ]) {
      expect(spec.input[0]).toEqual({ role: 'user', content: first })
      expect(spec.input.at(-1)?.role).toBe('user')
    }
  })

  it('names the teaching language when the course sets one', () => {
    expect(appRules({ ...course, teachingLanguage: 'Hebrew' })).toContain('Teach in Hebrew.')
    expect(appRules({ ...course, levels: [] })).toContain('(none recorded yet)')
  })

  it('slices page text and adds the stored vision summary', () => {
    const long = pageContextText({ ...page, text: 'x'.repeat(9000) })
    expect(long.length).toBeLessThan(6300)
    expect(long).toContain('[…truncated]')
    const withVision = pageContextText({
      ...page,
      vision: { summary: 'A Gantt chart.', figures: [{ id: 'f1', kind: 'chart', bbox: null, caption: 'Gantt', whatItShows: 'P1-P3', explanation: 'Read left to right.', keyTerms: [] }] },
    })
    expect(withVision).toContain('Page summary: A Gantt chart.')
    expect(withVision).toContain('- f1 (chart) "Gantt": P1-P3 Read left to right.')
  })

  it('picks tiers, caching and images per call (SPEC.md 7.2)', () => {
    expect(visionCall(course, page)).toMatchObject({ tier: 'default', cache: { gcTime: 86_400_000 }, images: 'page' })
    expect(explainCall(course, page, { kind: 'page' }, { withImages: true })).toMatchObject({ tier: 'default', cache: true, images: 'page' })
    expect(explainCall(course, page, { kind: 'page' }, { withImages: true, deeper: true }).tier).toBe('complex')
    expect(explainCall(course, page, { kind: 'page' }, { withImages: false, regenerate: true })).toMatchObject({ cache: false, images: 'none' })
    const fig = { id: 'f2', kind: 'table' as const, bbox: null, caption: 'Big-O', whatItShows: 'costs', explanation: '', keyTerms: [] }
    const f = explainCall(course, page, { kind: 'figure', figure: fig }, { withImages: true })
    expect(f.images).toBe('page+crop')
    expect(f.input.at(-1)?.content).toContain('figure f2 (table: "Big-O")')
    // F-32: a boxed area sends the page and the crop, and says what the crop is.
    const region = explainCall(course, page, { kind: 'region', bbox: [0.1, 0.2, 0.3, 0.4] }, { withImages: true })
    expect(region.images).toBe('page+crop')
    expect(region.input.at(-1)?.content).toContain('the second is the boxed area cropped from it')
    expect(explainCall({ ...course, mode: 'cram' }, page, { kind: 'page' }, { withImages: true }).input.at(-1)?.content).toContain('Cram mode')
    expect(chatCall(course, page, '', [], 'hi')).toMatchObject({ cache: false, images: 'none' })
  })

  it('keeps only the last 10 chat turns, starting on a user turn, plus instructions and context', () => {
    const history = Array.from({ length: 15 }, (_, i) => ({ role: i % 2 ? ('assistant' as const) : ('user' as const), content: `t${i}` }))
    const spec = chatCall(course, page, 'sel', history, 'next')
    expect(spec.input).toHaveLength(2 + 9 + 1)
    expect(spec.input[2]).toEqual({ role: 'user', content: 't6' })
    expect(spec.input.at(-1)).toEqual({ role: 'user', content: 'next' })
  })

  it('gives the skill map the outline, first lines and existing names', () => {
    const spec = skillMapCall(course, { name: 'L5.pdf', pageCount: 2, outline: [{ title: 'Intro', page: 1 }], firstLines: ['First page', 'Second'] }, ['Round robin'])
    const text = spec.input.map((t) => t.content).join('\n')
    expect(text).toContain('- Intro [p.1]')
    expect(text).toContain('p.2: Second')
    expect(text).toContain('"Round robin"')
  })
})

describe('validateVision', () => {
  it('coerces a good reply', () => {
    const v = validateVision({
      summary: ' Scheduling ',
      figures: [
        { id: 'f1', kind: 'chart', bbox: [0.1, 0.2, 0.5, 0.3], caption: 'Gantt', whatItShows: 'x', explanation: 'y', keyTerms: ['q', 3, ''] },
        { id: 'f1', kind: 'weird', bbox: [10, 20, 50, 30], whatItShows: 'percent box' },
        { kind: 'table', bbox: 'nope', caption: 'no box' },
        { kind: 'diagram' },
      ],
    })!
    expect(v.summary).toBe('Scheduling')
    expect(v.figures).toHaveLength(3)
    expect(v.figures[0]).toMatchObject({ id: 'f1', kind: 'chart', bbox: [0.1, 0.2, 0.5, 0.3], keyTerms: ['q'] })
    expect(v.figures[1]).toMatchObject({ id: 'f1x', kind: 'other' })
    expect(v.figures[1].bbox?.map((n) => Math.round(n * 100))).toEqual([10, 20, 50, 30])
    expect(v.figures[2]).toMatchObject({ id: 'f3', bbox: null })
  })

  it('clamps boxes into the page and drops degenerate ones', () => {
    const v = validateVision({ summary: 's', figures: [{ whatItShows: 'a', bbox: [0.9, 0.9, 0.5, 0.5] }, { whatItShows: 'b', bbox: [0.5, 0.5, 0, 0.2] }] })!
    expect(v.figures[0].bbox).toEqual([0.9, 0.9, 0.09999999999999998, 0.09999999999999998])
    expect(v.figures[1].bbox).toBeNull()
  })

  it('rejects replies without a summary or a figures list', () => {
    expect(validateVision(null)).toBeNull()
    expect(validateVision([])).toBeNull()
    expect(validateVision({ figures: [] })).toBeNull()
    expect(validateVision({ summary: 'x' })).toBeNull()
    expect(validateVision({ summary: 'x', figures: [] })).toEqual({ summary: 'x', figures: [] })
  })
})

describe('validateSkillMap and mergeSkills', () => {
  it('keeps named subskills with in-range pages', () => {
    const v = validateSkillMap(
      { subskills: [{ name: 'A', pages: [3, 1, 1, 99, 'x'] }, { name: 'a', pages: [2] }, { name: '', pages: [1] }, { name: 'B', parent: 'P' }] },
      10,
    )
    expect(v).toEqual([{ name: 'A', pages: [1, 3] }, { name: 'B', parent: 'P', pages: [] }])
    expect(validateSkillMap({ subskills: [] }, 10)).toBeNull()
    expect(validateSkillMap({}, 10)).toBeNull()
  })

  it('merges by name, replaces this document’s pages and keeps levels', () => {
    const existing: Skill[] = [
      { slug: skillSlug('Round robin'), courseId: 'c', name: 'Round robin', parent: null, pages: [{ doc: 'd1', n: 2 }, { doc: 'd2', n: 5 }], level: 3, streak: 1, failsByKind: {}, adversarialInStreak: false, review: null, peakLevel: 3, updatedAt: 1 },
    ]
    const r = mergeSkills('c', existing, 'd1', [{ name: 'round ROBIN', pages: [7] }, { name: 'Deadlock', parent: 'OS', pages: [9] }], 50)
    expect(r.skills).toHaveLength(2)
    expect(r.skills[0]).toMatchObject({ name: 'Round robin', level: 3, pages: [{ doc: 'd2', n: 5 }, { doc: 'd1', n: 7 }], updatedAt: 50 })
    expect(r.skills[1]).toMatchObject({ name: 'Deadlock', parent: 'OS', level: 0, pages: [{ doc: 'd1', n: 9 }] })
    expect(r.changed.sort()).toEqual([skillSlug('Deadlock'), skillSlug('Round robin')].sort())
    expect(skillsForPage(r.skills, 'd1', 9).map((s) => s.name)).toEqual(['Deadlock'])
    expect(overallPercent(r.skills)).toBe(30)
  })

  it('makes stable, key-safe slugs, also for Hebrew names', () => {
    expect(skillSlug('Round Robin')).toBe(skillSlug('round  robin'))
    expect(skillSlug('Round Robin')).toMatch(/^round-robin-[0-9a-f]{8}$/)
    expect(skillSlug('תזמון תהליכים')).toMatch(/^[0-9a-f]{8}$/)
    expect(skillSlug('תזמון תהליכים')).not.toBe(skillSlug('זיכרון'))
  })
})

describe('citedPages', () => {
  it('reads [p.N], [p. N] and ranges', () => {
    expect(citedPages('see [p.4], [p. 2] and [pp.7-9]; not p.5')).toEqual([2, 4, 7, 8, 9])
  })
})

describe('check questions and grading (calls d and e)', () => {
  const req = {
    skill: 'Round robin',
    level: 1,
    targetLevel: 2,
    kind: 'trace',
    adversarial: false,
    isReview: false,
    pages: [[5, 'Each process runs for one quantum.']] as Array<[number, string]>,
    docName: 'L5.pdf',
    asked: ['Earlier question about P1'],
    misconceptions: ['thinks SJF order applies'],
  }

  it('asks for one question of the engine-chosen kind and level, with hints, and never sends the answer', () => {
    const spec = questionCall(course, req)
    const text = spec.input.map((t) => t.content).join('\n')
    expect(spec).toMatchObject({ tier: 'default', cache: false, fixture: 'question' })
    expect(text).toContain('Drill type: trace')
    expect(text).toContain('Target level: 2/5')
    expect(text).toContain('[p.5]')
    expect(text).toContain('Earlier question about P1')
    expect(text).toContain('"thinks SJF order applies"')
    expect(text).toContain('"hints"')
    expect(questionCall(course, { ...req, adversarial: true }).input.at(-1)?.content).toContain('adversarial')
  })

  it('validates a question reply', () => {
    expect(validateQuestion({ question: 'Q?', expected: 'A', rubric: 'R', hints: ['a', 'b', 'c', 'd', 5] })).toEqual({ question: 'Q?', expected: 'A', rubric: 'R', hints: ['a', 'b', 'c'] })
    expect(validateQuestion({ question: 'Q?' })).toBeNull()
    expect(validateQuestion({ expected: 'A' })).toBeNull()
    expect(validateQuestion('Q?')).toBeNull()
  })

  it('grades on the quick tier, strictly in exam mode', () => {
    const spec = gradeCall(course, { skill: 'RR', kind: 'trace', question: 'Q', expected: 'E', rubric: 'R', answer: 'my answer', hintsUsed: 1 })
    expect(spec).toMatchObject({ tier: 'quick', cache: false })
    expect(spec.input.at(-1)?.content).toContain('strict exam marker')
    expect(spec.input.at(-1)?.content).toContain('my answer')
  })

  it('validates a grade: verdict and feedback required, misconception only when wrong', () => {
    expect(validateGrade({ verdict: 'Wrong ', misconception: 'x', feedback: 'f' })).toEqual({ verdict: 'wrong', misconception: 'x', feedback: 'f' })
    expect(validateGrade({ verdict: 'correct', misconception: 'x', feedback: 'f' })).toEqual({ verdict: 'correct', misconception: null, feedback: 'f' })
    expect(validateGrade({ verdict: 'maybe', feedback: 'f' })).toBeNull()
    expect(validateGrade({ verdict: 'correct' })).toBeNull()
  })

  it('re-explains what was missed without asking a new question', () => {
    const spec = explainCall(course, page, { kind: 'missed', skill: 'RR', question: 'Q?', answer: 'A', feedback: 'F' }, { withImages: false })
    const last = spec.input.at(-1)!.content
    expect(last).toContain('from a different angle')
    expect(last).toContain('Do not ask a new question')
  })
})
