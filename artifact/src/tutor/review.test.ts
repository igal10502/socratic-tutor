import { describe, expect, it } from 'vitest'
import { daysBetween, dueLabel, reviewQueue, type QueueCourse } from './review.ts'

const sk = (slug: string, level: number, due: string | null) => ({ slug, name: slug.toUpperCase(), level, review: due ? { intervalIndex: 0, due } : null })

describe('review queue', () => {
  const courses: QueueCourse[] = [
    { id: 'os', name: 'OS', skills: [sk('rr', 3, '2026-12-04'), sk('dl', 4, '2026-12-02'), sk('ps', 3, '2026-12-06'), sk('new', 1, null)] },
    { id: 'net', name: 'Networks', skills: [sk('tcp', 3, '2026-12-03'), sk('udp', 3, '2026-12-20')] },
    { id: 'empty', name: 'Empty', skills: [] },
  ]

  it('interleaves due items across courses, most overdue first', () => {
    const { due, upcoming } = reviewQueue(courses, '2026-12-04')
    expect(due.map((i) => i.skill.slug)).toEqual(['dl', 'tcp', 'rr'])
    expect(due.map((i) => i.courseName)).toEqual(['OS', 'Networks', 'OS'])
    expect(upcoming.map((i) => i.skill.slug)).toEqual(['ps'])
  })

  it('labels due dates relative to today', () => {
    expect(daysBetween('2026-12-30', '2027-01-02')).toBe(3)
    expect(['2026-12-04', '2026-12-05', '2026-12-09', '2026-12-03', '2026-12-01'].map((d) => dueLabel(d, '2026-12-04'))).toEqual([
      'due today',
      'tomorrow',
      'in 5 days',
      '1 day overdue',
      '3 days overdue',
    ])
  })
})
