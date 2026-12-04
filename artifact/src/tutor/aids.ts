// Study aid exports (F-21): Markdown for flashcards, the cheat sheet and practice
// problems, and a CSV that Anki imports (front, back, tags). Pure.
import type { AidRecord } from '../lib/model.ts'
import { validateFlashcards, validatePractice, type Flashcard, type PracticeProblem } from './calls.ts'

export interface Aids {
  flashcards: Flashcard[] | null
  cheatSheet: string | null
  practice: PracticeProblem[] | null
}

/** Stored aids are the validated lists (and the sheet's text); read back through the same validators. */
export function readStoredAids(fc: AidRecord | null, cs: AidRecord | null, pr: AidRecord | null): Aids {
  return {
    flashcards: validateFlashcards({ cards: fc?.data }),
    cheatSheet: typeof cs?.data === 'string' && cs.data.trim() ? cs.data : null,
    practice: validatePractice({ problems: pr?.data }),
  }
}

export function flashcardsMarkdown(course: string, cards: Flashcard[]): string {
  const out = [`# Flashcards: ${course}`, '']
  cards.forEach((c, i) => out.push(`## ${i + 1}. ${c.front}`, '', c.back, '', ...(c.skill ? [`_${c.skill}_`, ''] : [])))
  return out.join('\n').trimEnd() + '\n'
}

const csvField = (s: string) => `"${s.replace(/"/g, '""')}"`
const tag = (s: string) => s.trim().replace(/\s+/g, '_').replace(/[^\p{L}\p{N}_-]/gu, '')

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/**
 * The little Markdown a card uses, as the HTML Anki shows: math in Anki's own
 * MathJax delimiters (\(…\), \[…\]), bold, italics, inline code, line breaks.
 */
export function ankiHtml(md: string): string {
  const math: string[] = []
  const keep = (tex: string, display: boolean) => {
    math.push(display ? `\\[${escapeHtml(tex)}\\]` : `\\(${escapeHtml(tex)}\\)`)
    return `\uE000${math.length - 1}\uE000`
  }
  let s = md.replace(/\$\$([\s\S]+?)\$\$/g, (_m, t: string) => keep(t.trim(), true)).replace(/\$([^$\n]+?)\$/g, (_m, t: string) => keep(t, false))
  s = escapeHtml(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<i>$2</i>')
    .replace(/\r?\n/g, '<br>')
  return s.replace(/\uE000(\d+)\uE000/g, (_m, i: string) => math[Number(i)])
}

/**
 * Anki "Notes in Plain Text" import: one note per line, comma-separated, fields in
 * double quotes (quotes doubled), HTML fields, the third field as tags.
 */
export function ankiCsv(cards: Flashcard[]): string {
  const rows = ['#separator:Comma', '#html:true', '#tags column:3']
  for (const c of cards) rows.push([csvField(ankiHtml(c.front)), csvField(ankiHtml(c.back)), csvField(tag(c.skill))].join(','))
  return rows.join('\n') + '\n'
}

export function practiceMarkdown(course: string, problems: PracticeProblem[], withAnswers: boolean): string {
  const out = [withAnswers ? `# Practice answer key: ${course}` : `# Practice problems: ${course}`, '']
  problems.forEach((p, i) => {
    out.push(`## ${i + 1}. ${p.skill} (level ${p.level})`, '', withAnswers ? p.answer : p.problem, '')
  })
  return out.join('\n').trimEnd() + '\n'
}
