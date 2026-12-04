// A one-shot hand-off from the Review screen or the course page to the reader:
// "open this document with the Check tab on this subskill and ask its question".
// Hash routes can't carry it (SPEC.md 4.4), so it lives in memory for one navigation.
import type { Skill, StudyDoc } from './model.ts'
import { navigate } from './router.ts'

interface CheckIntent {
  courseId: string
  skillSlug: string
}

let pending: CheckIntent | null = null

export function takeCheckIntent(courseId: string): string | null {
  if (!pending || pending.courseId !== courseId) return null
  const slug = pending.skillSlug
  pending = null
  return slug
}

/** The document and page to practise a skill on: its first page in a document that still exists. */
export function skillPage(skill: Skill, docs: StudyDoc[]): { doc: StudyDoc; page: number } | null {
  for (const ref of skill.pages) {
    const doc = docs.find((d) => d.id === ref.doc)
    if (doc) return { doc, page: Math.min(Math.max(1, ref.n), doc.pageCount) }
  }
  const doc = docs.find((d) => d.courseId === skill.courseId)
  return doc ? { doc, page: doc.lastPage } : null
}

/** Open the reader on the skill's pages with its check question (the click is the user's action). */
export function practise(skill: Skill, docs: StudyDoc[]): boolean {
  const at = skillPage(skill, docs)
  if (!at) return false
  pending = { courseId: skill.courseId, skillSlug: skill.slug }
  navigate({ name: 'doc', id: at.doc.id, page: at.page })
  return true
}
