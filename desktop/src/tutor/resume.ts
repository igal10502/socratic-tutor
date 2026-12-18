// Import a RESUME block (F-26; skill: "Session end" step 4): the compact state a
// Claude chat session prints, so a study session can move from a chat into
// StudyDesk. Parsing and the import plan are pure; the course page shows the plan
// and saves it. The same format is exported by the session summary (summary.ts).
import { MODES, skillSlug, type Mistake, type Mode, type Skill } from '../lib/model.ts'
import { addDays, INTERVALS, MAX_LEVEL } from './engine.ts'

export interface ResumeBlock {
  topic: string
  mode: Mode | null
  deadline: string | null
  levels: Array<{ name: string; level: number }>
  misconceptions: string[]
  reviewDue: Array<{ name: string; due: string }>
  nextFocus: string | null
}

const DATE = /^\d{4}-\d{2}-\d{2}$/
const none = (s: string) => !s.trim() || /^(none|n\/a|-|—)$/i.test(s.trim())

/** Read a RESUME block out of pasted text (other lines around it are ignored). Null if there is none. */
export function parseResume(text: string): ResumeBlock | null {
  const lines = text.replace(/\r/g, '').split('\n').map((l) => l.trim())
  const start = lines.findIndex((l) => /^RESUME\b/i.test(l.replace(/^`+/, '')))
  if (start < 0) return null
  const field = (name: string): string | null => {
    for (const l of lines.slice(start + 1, start + 12)) {
      const m = new RegExp(`^${name}\\s*:\\s*(.*)$`, 'i').exec(l)
      if (m) return m[1].trim()
    }
    return null
  }
  // "Topic: X | Mode: Y | Stack: Z | Deadline: D" (one line, or separate lines)
  const head = new Map<string, string>()
  const topicLine = lines.slice(start + 1, start + 12).find((l) => /^topic\s*:/i.test(l)) ?? ''
  for (const part of topicLine.split('|')) {
    const m = /^\s*([A-Za-z ]+?)\s*:\s*(.*)$/.exec(part)
    if (m) head.set(m[1].toLowerCase(), m[2].trim())
  }
  const get = (k: string) => head.get(k) ?? field(k) ?? ''
  const mode = get('mode').toLowerCase()
  const deadline = get('deadline')
  const levels = (field('levels') ?? '')
    .split(',')
    .map((p) => /^(.+?)\s*[=:]\s*(\d)\s*(?:\/\s*5)?$/.exec(p.trim()))
    .filter((m): m is RegExpExecArray => !!m)
    .map((m) => ({ name: m[1].trim(), level: Math.min(MAX_LEVEL, Math.max(0, Number(m[2]))) }))
  const mis = field('open misconceptions') ?? ''
  const misconceptions = none(mis) ? [] : mis.split(mis.includes(';') ? ';' : ',').map((s) => s.trim()).filter(Boolean)
  const reviewDue = [...(field('review due') ?? '').matchAll(/([^,(]+?)\s*\((\d{4}-\d{2}-\d{2})\)/g)].map((m) => ({ name: m[1].trim(), due: m[2] }))
  const focus = field('next focus') ?? ''
  return {
    topic: get('topic'),
    mode: MODES.includes(mode as Mode) ? (mode as Mode) : null,
    deadline: DATE.test(deadline) ? deadline : null,
    levels,
    misconceptions,
    reviewDue,
    nextFocus: none(focus) ? null : focus,
  }
}

const same = (a: string, b: string) => a.normalize('NFKC').trim().toLowerCase() === b.normalize('NFKC').trim().toLowerCase()

export interface ResumePlan {
  /** Every skill after the import, in map order (new ones at the end). */
  skills: Skill[]
  changed: string[]
  rows: Array<{ name: string; from: number | null; to: number }>
  /** New open misconceptions (already-open ones are not repeated). */
  mistakes: Array<{ slug: string; text: string }>
  /** Skills due for a quick review today, to confirm the levels still hold. */
  confirm: string[]
  course: { mode: Mode | null; deadline: string | null }
}

/**
 * What importing does: set each named skill's level (new skills are added without
 * pages), take its review date from the block (a skill at level 3+ without one is
 * due tomorrow, as the engine does), log the misconceptions on the next-focus
 * skill, and make the two strongest imported skills due today, so one or two quick
 * review questions confirm the levels still hold (skill: "pasting a resume block").
 */
export function planResumeImport(block: ResumeBlock, courseId: string, existing: Skill[], open: Mistake[], today: string, now: number): ResumePlan {
  const skills = existing.map((s) => ({ ...s }))
  const changed = new Set<string>()
  const rows: ResumePlan['rows'] = []
  for (const { name, level } of block.levels) {
    let s = skills.find((x) => same(x.name, name))
    const from = s ? s.level : null
    if (!s) {
      s = { slug: skillSlug(name), courseId, name, parent: null, pages: [], level: 0, streak: 0, failsByKind: {}, adversarialInStreak: false, review: null, peakLevel: 0, updatedAt: now }
      skills.push(s)
    }
    s.level = level
    s.peakLevel = Math.max(s.peakLevel, level)
    s.streak = 0
    s.adversarialInStreak = false
    const due = block.reviewDue.find((r) => same(r.name, name))?.due
    if (due) s.review = { intervalIndex: s.review?.intervalIndex ?? 0, due }
    else if (level >= 3 && !s.review) s.review = { intervalIndex: 0, due: addDays(today, INTERVALS[0]) }
    s.updatedAt = now
    changed.add(s.slug)
    rows.push({ name: s.name, from, to: level })
  }
  const imported = skills.filter((s) => changed.has(s.slug))
  const confirm = [...imported]
    .filter((s) => s.level >= 1)
    .sort((a, b) => b.level - a.level)
    .slice(0, 2)
    .map((s) => s.slug)
  for (const s of skills) if (confirm.includes(s.slug)) s.review = { intervalIndex: s.review?.intervalIndex ?? 0, due: today }
  const target =
    (block.nextFocus && skills.find((s) => same(s.name, block.nextFocus!))) || [...imported].sort((a, b) => a.level - b.level)[0] || skills[0]
  const mistakes = target
    ? block.misconceptions
        .filter((t) => !open.some((m) => m.open && m.skillSlug === target.slug && same(m.misconception, t)))
        .map((text) => ({ slug: target.slug, text: text.slice(0, 200) }))
    : []
  return { skills, changed: [...changed], rows, mistakes, confirm, course: { mode: block.mode, deadline: block.deadline } }
}
