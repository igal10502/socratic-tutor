// The tutor's behaviour comes only from backend/prompts/socratic_tutor.md (one source
// of truth, read at build time; the one import allowed across folders, SPEC.md 2.3).
import skillSource from '../../../backend/prompts/socratic_tutor.md?raw'

/** Port of _strip_frontmatter from backend/app/tutor/prompts.py. */
export function stripFrontmatter(text: string): string {
  if (text.startsWith('---')) {
    const end = text.indexOf('\n---', 3)
    if (end !== -1) return text.slice(end + 4).replace(/^\n+/, '')
  }
  return text
}

/** The skill text without its YAML frontmatter, as sent in every tutor call's leading turn. */
export const SKILL_TEXT: string = stripFrontmatter(skillSource)
