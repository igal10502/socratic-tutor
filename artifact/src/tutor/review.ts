// The review queue across courses (spec 4.2 "Review": today's due items,
// interleaved across courses; F-17). Pure: the Review page loads the records and
// this decides the order.
import { isDue, type ReviewItem } from './engine.ts'

export interface QueueSkill {
  slug: string
  name: string
  level: number
  review: ReviewItem | null
}

export interface QueueCourse {
  id: string
  name: string
  skills: QueueSkill[]
}

export interface QueueItem {
  courseId: string
  courseName: string
  skill: QueueSkill
  due: string
}

/** Days from `from` to `to` (local YYYY-MM-DD dates). */
export function daysBetween(from: string, to: string): number {
  const t = (d: string) => {
    const [y, m, day] = d.split('-').map(Number)
    return Date.UTC(y, m - 1, day)
  }
  return Math.round((t(to) - t(from)) / 86_400_000)
}

const byDueThenLevel = (a: QueueItem, b: QueueItem) => a.due.localeCompare(b.due) || a.skill.level - b.skill.level

/**
 * Due items (due today or earlier), interleaved across courses: the most overdue
 * item of each course in turn. Upcoming: the next `days` days, by date.
 */
export function reviewQueue(courses: QueueCourse[], today: string, days = 7): { due: QueueItem[]; upcoming: QueueItem[] } {
  const items = courses.flatMap((c) =>
    c.skills.filter((s) => s.review).map((s): QueueItem => ({ courseId: c.id, courseName: c.name, skill: s, due: s.review!.due })),
  )
  const perCourse = courses
    .map((c) => items.filter((i) => i.courseId === c.id && isDue(i.skill.review, today)).sort(byDueThenLevel))
    .filter((l) => l.length > 0)
    // The course with the most overdue item goes first.
    .sort((a, b) => byDueThenLevel(a[0], b[0]))
  const due: QueueItem[] = []
  for (let round = 0; perCourse.some((l) => l.length > round); round++) {
    for (const l of perCourse) if (l[round]) due.push(l[round])
  }
  const upcoming = items
    .filter((i) => !isDue(i.skill.review, today) && daysBetween(today, i.due) <= days)
    .sort(byDueThenLevel)
  return { due, upcoming }
}

/** "today", "tomorrow", "in 3 days", "2 days overdue". */
export function dueLabel(due: string, today: string): string {
  const d = daysBetween(today, due)
  if (d === 0) return 'due today'
  if (d === 1) return 'tomorrow'
  if (d > 1) return `in ${d} days`
  return d === -1 ? '1 day overdue' : `${-d} days overdue`
}
