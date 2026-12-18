// Final assessment results (F-20): grades go through the engine like any check
// answer (the model never sets levels), then a report: score, per-subskill result,
// the updated skill map and the top 3 gaps. Pure.
import { applyGrade, type Mode, type ReviewItem, type SkillState } from './engine.ts'
import { skillMapText } from './summary.ts'

export interface AssessedItem {
  skillId: string
  skillName: string
  kind: string
  targetLevel: number
  adversarial: boolean
  question: string
  answer: string
  verdict: 'correct' | 'partial' | 'wrong'
  feedback: string
  misconception: string | null
}

export interface AssessmentOutcome {
  states: Record<string, SkillState>
  /** Level before and after, per skill that was asked about. */
  changes: Record<string, { before: number; after: number }>
  misconceptions: Array<{ skillId: string; text: string; question: string; answer: string }>
  score: number
  total: number
}

const POINTS = { correct: 1, partial: 0.5, wrong: 0 } as const

/**
 * Apply every answered question in order, as a non-review question at its target
 * level with no hints. A skipped question scores 0 but leaves the level alone (it
 * says nothing about what the user knows).
 */
export function applyAssessment(states: Record<string, SkillState>, items: AssessedItem[], today: string): AssessmentOutcome {
  const next: Record<string, SkillState> = { ...states }
  const changes: AssessmentOutcome['changes'] = {}
  const misconceptions: AssessmentOutcome['misconceptions'] = []
  let score = 0
  for (const it of items) {
    const before = next[it.skillId]
    if (!before) continue
    changes[it.skillId] ??= { before: before.level, after: before.level }
    score += POINTS[it.verdict]
    if (!it.answer.trim()) continue
    const r = applyGrade(before, { kind: it.kind, targetLevel: it.targetLevel, adversarial: it.adversarial, isReview: false }, { verdict: it.verdict, misconception: it.misconception }, 0, today)
    next[it.skillId] = r.state
    changes[it.skillId].after = r.state.level
    if (r.misconception) misconceptions.push({ skillId: it.skillId, text: r.misconception, question: it.question, answer: it.answer })
  }
  return { states: next, changes, misconceptions, score, total: items.length }
}

export interface ReportInput {
  course: { name: string; mode: Mode; deadline: string | null }
  items: AssessedItem[]
  outcome: AssessmentOutcome
  skills: Array<{ slug: string; name: string; level: number; review: ReviewItem | null }>
  topGaps: string[]
  examEstimate: string | null
  openMistakes: Array<{ skill: string; misconception: string }>
  today: string
}

const MARK = { correct: '✓', partial: '½', wrong: '✗' } as const

export function assessmentReport(r: ReportInput): string {
  const pct = r.outcome.total ? Math.round((r.outcome.score / r.outcome.total) * 100) : 0
  const lines = [`Final assessment: ${r.course.name} (${r.course.mode}), ${r.today}`, `Score: ${r.outcome.score} / ${r.outcome.total} (${pct}%)`, '', 'Per subskill:']
  const order: string[] = []
  for (const it of r.items) if (!order.includes(it.skillId)) order.push(it.skillId)
  for (const id of order) {
    const its = r.items.filter((i) => i.skillId === id)
    const ch = r.outcome.changes[id]
    const level = ch ? (ch.before === ch.after ? `level ${ch.after}` : `level ${ch.before} → ${ch.after}`) : ''
    lines.push(`- ${its[0].skillName}: ${its.map((i) => (i.answer.trim() ? MARK[i.verdict] : '– skipped')).join(' ')} · ${level}`)
  }
  lines.push('', 'Top gaps:')
  lines.push(...(r.topGaps.length ? r.topGaps.map((g, i) => `${i + 1}. ${g}`) : ['- none named']))
  if (r.examEstimate) lines.push('', `Exam estimate: ${r.examEstimate}`)
  lines.push('', skillMapText({ course: r.course, skills: r.skills, openMistakes: r.openMistakes, nextFocus: null, today: r.today }))
  return lines.join('\n')
}
