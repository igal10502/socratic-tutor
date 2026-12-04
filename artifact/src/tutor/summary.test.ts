import { describe, expect, it } from 'vitest'
import { bar, resumeBlock, sessionSummary, skillMapText, type SummaryInput } from './summary.ts'

const input: SummaryInput = {
  course: { name: 'Operating Systems', mode: 'exam', deadline: '2027-01-20' },
  skills: [
    { slug: 'ps', name: 'Process states', level: 4, review: { intervalIndex: 1, due: '2026-12-07' } },
    { slug: 'rr', name: 'Round robin', level: 1, review: null },
    { slug: 'dl', name: 'Deadlock', level: 3, review: { intervalIndex: 0, due: '2026-12-04' } },
  ],
  startLevels: { ps: 3, rr: 2 },
  answered: 7,
  correct: 4,
  partial: 1,
  openMistakes: [{ skill: 'Round robin', misconception: 'thinks the shortest job runs first' }],
  nextFocus: 'rr',
  today: '2026-12-04',
}

describe('session summary', () => {
  it('draws 10-cell bars, 2 cells per level', () => {
    expect(bar(0)).toBe('░░░░░░░░░░')
    expect(bar(3)).toBe('██████░░░░')
    expect(bar(5)).toBe('██████████')
  })

  it('renders the skill map in the skill format', () => {
    const text = skillMapText(input)
    expect(text).toContain('Topic: Operating Systems (Mode: exam)    Overall: █████░░░░░ 53%')
    expect(text).toContain('Process states              [████████░░]  4/5  * independent')
    expect(text).toContain('Round robin                 [██░░░░░░░░]  1/5  <- next focus')
    expect(text).toContain('Review due: Deadlock')
  })

  it('reports changes, open misconceptions, reviews and a RESUME block', () => {
    const text = sessionSummary(input)
    expect(text).toContain('Questions: 7 answered · 4 correct · 1 partly right · 2 missed or shown')
    expect(text).toContain('Improved: Process states 3 → 4')
    expect(text).toContain('Dropped: Round robin 2 → 1')
    expect(text).toContain('- Round robin: thinks the shortest job runs first')
    expect(text).toContain('Review next: Deadlock (2026-12-04), Process states (2026-12-07)')
    expect(resumeBlock(input).split('\n')).toEqual([
      'RESUME socratic-tutor',
      'Topic: Operating Systems | Mode: exam | Stack: n/a | Deadline: 2027-01-20',
      'Levels: Process states=4, Round robin=1, Deadlock=3',
      'Open misconceptions: thinks the shortest job runs first',
      'Review due: Deadlock (2026-12-04), Process states (2026-12-07)',
      'Next focus: Round robin',
    ])
  })
})
