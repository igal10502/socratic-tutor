// Session-end summary (skill: "Session end"; SPEC.md A4): the final skill map, what
// changed, open misconceptions, what is due for review and a RESUME block the user
// can paste into a Claude chat (F-26 format). Plain text so it copies anywhere.
import { MAX_LEVEL, overall, type Mode, type ReviewItem } from './engine.ts'

export interface SummarySkill {
  slug: string
  name: string
  level: number
  review: ReviewItem | null
}

export interface SummaryInput {
  course: { name: string; mode: Mode; deadline: string | null }
  /** Map order. */
  skills: SummarySkill[]
  /** Level of each skill (by slug) when this session first touched it. */
  startLevels: Record<string, number>
  answered: number
  correct: number
  partial: number
  openMistakes: Array<{ skill: string; misconception: string }>
  /** Slug of the skill to work on next. */
  nextFocus: string | null
  today: string
}

/** 10 cells, 2 per level, as in the skill. */
export function bar(level: number): string {
  const full = Math.max(0, Math.min(10, Math.round(level * 2)))
  return '█'.repeat(full) + '░'.repeat(10 - full)
}

const RULE = '-'.repeat(72)

function pad(text: string, width: number): string {
  const chars = [...text]
  return chars.length >= width ? `${chars.slice(0, width - 1).join('')}…` : text + ' '.repeat(width - chars.length)
}

/** The skill map block, in the skill's format. */
export function skillMapText(input: Pick<SummaryInput, 'course' | 'skills' | 'openMistakes' | 'nextFocus' | 'today'>): string {
  const pct = overall(input.skills.map((s) => s.level))
  const lines = [`Topic: ${input.course.name} (Mode: ${input.course.mode})    Overall: ${bar((pct / 100) * MAX_LEVEL)} ${pct}%`, RULE]
  for (const s of input.skills) {
    const mark = s.slug === input.nextFocus ? '  <- next focus' : s.level >= 4 ? '  * independent' : ''
    lines.push(`${pad(s.name, 28)}[${bar(s.level)}]  ${s.level}/5${mark}`)
  }
  const due = input.skills.filter((s) => s.review && s.review.due <= input.today).map((s) => s.name)
  lines.push(RULE, `${pad(`Misconceptions open: ${input.openMistakes.length}`, 28)}Review due: ${due.join(', ') || 'none'}`)
  return lines.join('\n')
}

/** Skills in the review queue, soonest first: "Name (YYYY-MM-DD)". */
function reviewList(skills: SummarySkill[]): string {
  const r = skills.filter((s) => s.review).sort((a, b) => a.review!.due.localeCompare(b.review!.due))
  return r.map((s) => `${s.name} (${s.review!.due})`).join(', ') || 'none'
}

export function resumeBlock(input: SummaryInput): string {
  const focus = input.skills.find((s) => s.slug === input.nextFocus)
  return [
    'RESUME socratic-tutor',
    `Topic: ${input.course.name} | Mode: ${input.course.mode} | Stack: n/a | Deadline: ${input.course.deadline ?? 'none'}`,
    `Levels: ${input.skills.map((s) => `${s.name}=${s.level}`).join(', ') || 'none'}`,
    `Open misconceptions: ${input.openMistakes.map((m) => m.misconception).join('; ') || 'none'}`,
    `Review due: ${reviewList(input.skills)}`,
    `Next focus: ${focus?.name ?? 'none'}`,
  ].join('\n')
}

/** The whole copyable summary. */
export function sessionSummary(input: SummaryInput): string {
  const changes = input.skills
    .filter((s) => s.slug in input.startLevels && input.startLevels[s.slug] !== s.level)
    .map((s) => ({ s, from: input.startLevels[s.slug] }))
  const up = changes.filter((c) => c.s.level > c.from).map((c) => `${c.s.name} ${c.from} → ${c.s.level}`)
  const down = changes.filter((c) => c.s.level < c.from).map((c) => `${c.s.name} ${c.from} → ${c.s.level}`)
  const wrong = input.answered - input.correct - input.partial
  const out = [
    `StudyDesk session: ${input.course.name} (${input.course.mode}), ${input.today}`,
    `Questions: ${input.answered} answered · ${input.correct} correct · ${input.partial} partly right · ${Math.max(0, wrong)} missed or shown`,
    '',
    skillMapText(input),
    '',
    `Improved: ${up.join(', ') || 'no level changes yet'}`,
  ]
  if (down.length) out.push(`Dropped: ${down.join(', ')}`)
  out.push('Misconceptions still open:')
  out.push(...(input.openMistakes.length ? input.openMistakes.map((m) => `- ${m.skill}: ${m.misconception}`) : ['- none']))
  out.push(`Review next: ${reviewList(input.skills)}`, '', resumeBlock(input))
  return out.join('\n')
}
