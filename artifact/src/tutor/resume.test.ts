import { describe, expect, it } from 'vitest'
import type { Skill } from '../lib/model.ts'
import { parseResume, planResumeImport } from './resume.ts'
import { resumeBlock, type SummaryInput } from './summary.ts'

const BLOCK = `Sure! Here is your block:

\`\`\`text
RESUME socratic-tutor
Topic: Operating Systems | Mode: exam | Stack: C | Deadline: 2027-01-20
Levels: Process states=4, Round robin=3, Deadlock=1
Open misconceptions: thinks RR picks the shortest job; forgets the quantum resets
Review due: Process states (2026-12-06), Round robin (2026-12-09)
Next focus: Deadlock
\`\`\``

const skill = (slug: string, name: string, level: number): Skill => ({
  slug,
  courseId: 'c',
  name,
  parent: null,
  pages: [{ doc: 'd', n: 1 }],
  level,
  streak: 1,
  failsByKind: {},
  adversarialInStreak: false,
  review: null,
  peakLevel: level,
  updatedAt: 1,
})

describe('RESUME blocks (F-26)', () => {
  it('reads a block out of a chat reply', () => {
    expect(parseResume(BLOCK)).toEqual({
      topic: 'Operating Systems',
      mode: 'exam',
      deadline: '2027-01-20',
      levels: [
        { name: 'Process states', level: 4 },
        { name: 'Round robin', level: 3 },
        { name: 'Deadlock', level: 1 },
      ],
      misconceptions: ['thinks RR picks the shortest job', 'forgets the quantum resets'],
      reviewDue: [
        { name: 'Process states', due: '2026-12-06' },
        { name: 'Round robin', due: '2026-12-09' },
      ],
      nextFocus: 'Deadlock',
    })
    expect(parseResume('no block here')).toBeNull()
    expect(parseResume('RESUME socratic-tutor\nTopic: X | Mode: party | Deadline: none\nLevels: A=9\nOpen misconceptions: none\nNext focus: none')).toMatchObject({
      mode: null,
      deadline: null,
      levels: [{ name: 'A', level: 5 }],
      misconceptions: [],
      nextFocus: null,
    })
  })

  it('reads back what the session summary exports', () => {
    const input: SummaryInput = {
      course: { name: 'OS', mode: 'cram', deadline: null },
      skills: [
        { slug: 'a', name: 'Paging', level: 2, review: null },
        { slug: 'b', name: 'TLB', level: 3, review: { intervalIndex: 0, due: '2026-12-05' } },
      ],
      startLevels: {},
      answered: 0,
      correct: 0,
      partial: 0,
      openMistakes: [{ skill: 'Paging', misconception: 'pages and frames are the same' }],
      nextFocus: 'a',
      today: '2026-12-04',
    }
    expect(parseResume(resumeBlock(input))).toEqual({
      topic: 'OS',
      mode: 'cram',
      deadline: null,
      levels: [
        { name: 'Paging', level: 2 },
        { name: 'TLB', level: 3 },
      ],
      misconceptions: ['pages and frames are the same'],
      reviewDue: [{ name: 'TLB', due: '2026-12-05' }],
      nextFocus: 'Paging',
    })
  })

  it('plans the import: levels, new skills, review dates, a quick confirmation and the misconceptions', () => {
    const existing = [skill('ps', 'process states', 0), skill('mem', 'Memory', 2)]
    const open = [{ id: 'm', courseId: 'c', skillSlug: 'x', question: '', answer: '', misconception: 'old', pages: [], open: true, at: 1 }]
    const plan = planResumeImport(parseResume(BLOCK)!, 'c', existing, open, '2026-12-04', 99)
    expect(plan.rows).toEqual([
      { name: 'process states', from: 0, to: 4 },
      { name: 'Round robin', from: null, to: 3 },
      { name: 'Deadlock', from: null, to: 1 },
    ])
    expect(plan.skills.map((s) => s.name)).toEqual(['process states', 'Memory', 'Round robin', 'Deadlock'])
    expect(plan.changed).toHaveLength(3)
    const by = (n: string) => plan.skills.find((s) => s.name === n)!
    // The two strongest are due today to confirm the levels; the block's dates otherwise.
    expect(plan.confirm).toEqual(['ps', by('Round robin').slug])
    expect(by('process states')).toMatchObject({ level: 4, peakLevel: 4, streak: 0, review: { due: '2026-12-04' } })
    expect(by('Round robin').review).toEqual({ intervalIndex: 0, due: '2026-12-04' })
    expect(by('Deadlock')).toMatchObject({ level: 1, review: null, pages: [] })
    expect(by('Memory')).toEqual(existing[1])
    expect(plan.mistakes).toEqual([
      { slug: by('Deadlock').slug, text: 'thinks RR picks the shortest job' },
      { slug: by('Deadlock').slug, text: 'forgets the quantum resets' },
    ])
    expect(plan.course).toEqual({ mode: 'exam', deadline: '2027-01-20' })
  })
})
