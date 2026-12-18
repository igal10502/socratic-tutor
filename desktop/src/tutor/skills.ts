// Merge a document's proposed subskills (call b) into the course skill map. Pure:
// returns the skills to write. Levels, streaks and fails are never touched here.
import { skillSlug, type Skill } from '../lib/model.ts'
import type { ProposedSkill } from './calls.ts'

export interface MergeResult {
  /** Every skill of the course after the merge, in map order. */
  skills: Skill[]
  /** Slugs that changed and must be written. */
  changed: string[]
}

const sameName = (a: string, b: string) => a.normalize('NFKC').trim().toLowerCase() === b.normalize('NFKC').trim().toLowerCase()

export function mergeSkills(courseId: string, existing: Skill[], docId: string, proposed: ProposedSkill[], now: number): MergeResult {
  const skills = existing.map((s) => ({ ...s, pages: [...s.pages] }))
  const changed = new Set<string>()
  // Re-running the map for a document replaces that document's pages everywhere.
  for (const s of skills) {
    const kept = s.pages.filter((p) => p.doc !== docId)
    if (kept.length !== s.pages.length) {
      s.pages = kept
      changed.add(s.slug)
    }
  }
  for (const p of proposed) {
    let s = skills.find((x) => sameName(x.name, p.name))
    if (!s) {
      s = {
        slug: skillSlug(p.name),
        courseId,
        name: p.name,
        parent: p.parent ?? null,
        pages: [],
        level: 0,
        streak: 0,
        failsByKind: {},
        adversarialInStreak: false,
        review: null,
        peakLevel: 0,
        updatedAt: now,
      }
      skills.push(s)
    } else if (!s.parent && p.parent) {
      s.parent = p.parent
    }
    s.pages = [...s.pages, ...p.pages.map((n) => ({ doc: docId, n }))]
    s.updatedAt = now
    changed.add(s.slug)
  }
  return { skills, changed: [...changed] }
}

/** Overall = mean level ÷ 5, as a percentage (SPEC.md 6). */
export function overallPercent(skills: Pick<Skill, 'level'>[]): number {
  if (skills.length === 0) return 0
  return Math.round((skills.reduce((n, s) => n + s.level, 0) / skills.length / 5) * 100)
}

/** Skills that teach a given page of a document. */
export function skillsForPage(skills: Skill[], docId: string, n: number): Skill[] {
  return skills.filter((s) => s.pages.some((p) => p.doc === docId && p.n === n))
}
