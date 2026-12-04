// Tutor prompt builders and reply validators (SPEC.md 7). Every call starts with a
// leading user turn: the socratic-tutor skill (the only source of tutor behaviour)
// plus the App rules block. Then the context, then the request. JSON replies are
// checked field by field here; an invalid reply is never saved.
import type { ChatTurn, ModelTier } from '../platform/types.ts'
import type { Mode } from '../lib/model.ts'
import { SKILL_TEXT } from './skill.ts'

/** Bump a version when its prompt changes: cached vision rows carry it. */
export const PROMPT_VERSION = {
  vision: 'vision-1',
  skillMap: 'skills-1',
  explain: 'explain-1',
  chat: 'chat-1',
} as const

export const PAGE_TEXT_CHARS = 6000
export const SELECTION_CHARS = 2000
export const CHAT_TURNS = 10

// ---------- shared context ----------

export interface CourseContext {
  name: string
  mode: Mode
  /** 'auto' = follow the user's language (DA-4). */
  teachingLanguage: string
  /** Current levels for the subskills this request touches (the app owns them). */
  levels?: Array<{ name: string; level: number }>
}

export interface PageContext {
  docName: string
  page: number
  pageCount: number
  text: string
  vision?: VisionResult | null
}

export function appRules(c: CourseContext): string {
  const language =
    c.teachingLanguage === 'auto'
      ? 'Follow the language the user writes in. With no user text, use the language of the course material.'
      : `Teach in ${c.teachingLanguage}.`
  const levels = c.levels?.length
    ? c.levels.map((l) => `- ${l.name}: ${l.level}/5`).join('\n')
    : '- (none recorded yet)'
  return [
    '## App rules',
    '',
    "- You are running inside StudyDesk. The app tracks levels, the skill map and review dates. Don't print the skill map or decide levels.",
    '- When asked for JSON, reply with only that JSON.',
    '- Cite pages as [p.N].',
    '- Diagrams: fenced `mermaid` blocks. Math: `$…$` / `$$…$$` (KaTeX).',
    '',
    `Course: ${c.name}`,
    `Mode: ${c.mode}`,
    `Teaching language: ${language}`,
    'Current levels:',
    levels,
  ].join('\n')
}

/** The leading user turn of every call (SPEC.md 7.1 step 1). */
export function instructionsTurn(c: CourseContext): string {
  return `${SKILL_TEXT.trim()}\n\n${appRules(c)}`
}

export function clip(text: string, max: number): string {
  const t = text.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
  return t.length > max ? `${t.slice(0, max)}\n[…truncated]` : t
}

/** Compact text form of a stored vision result, for later calls that can't see the image. */
export function visionSummaryText(v: VisionResult): string {
  const figs = v.figures.map(
    (f) => `- ${f.id} (${f.kind})${f.caption ? ` "${f.caption}"` : ''}: ${f.whatItShows} ${f.explanation}`.trim(),
  )
  return [`Page summary: ${v.summary}`, ...(figs.length ? ['Figures on the page:', ...figs] : [])].join('\n')
}

/** SPEC.md 7.1 step 2. */
export function pageContextText(p: PageContext): string {
  const parts = [
    `Document: ${p.docName}`,
    `Page: ${p.page} of ${p.pageCount}`,
    '',
    'Page text (from the PDF text layer):',
    '"""',
    clip(p.text, PAGE_TEXT_CHARS) || '(no extractable text on this page)',
    '"""',
  ]
  if (p.vision) parts.push('', 'What the page shows (from an earlier look at the page image):', visionSummaryText(p.vision))
  return parts.join('\n')
}

export interface CallSpec {
  input: ChatTurn[]
  tier: ModelTier
  cache: boolean | { gcTime: number }
  /** Images to attach, in order, described in the request text. */
  images: 'none' | 'page' | 'page+crop'
  /** Dev mock only. */
  fixture: string
}

const turns = (...contents: string[]): ChatTurn[] => contents.map((content) => ({ role: 'user', content }))

// ---------- a: vision pass for one page ----------

export const FIGURE_KINDS = ['diagram', 'chart', 'table', 'formula', 'code', 'photo', 'other'] as const
export type FigureKind = (typeof FIGURE_KINDS)[number]

export interface Figure {
  id: string
  kind: FigureKind
  /** [x, y, w, h] as fractions of the page image, origin top-left; null if not given. */
  bbox: [number, number, number, number] | null
  caption: string
  whatItShows: string
  explanation: string
  keyTerms: string[]
}

export interface VisionResult {
  summary: string
  figures: Figure[]
  ocrText?: string
}

export function visionCall(course: CourseContext, page: PageContext): CallSpec {
  const request = [
    `The attached image is page ${page.page} of "${page.docName}".`,
    'Look at the whole page, including everything the text layer misses: diagrams, charts, tables, formulas, code screenshots and photos.',
    'Reply with only this JSON:',
    '{"summary": "<2-4 sentences: what this page teaches>",',
    ' "figures": [{"id": "f1", "kind": "diagram|chart|table|formula|code|photo|other",',
    '   "bbox": [x, y, w, h], "caption": "<its caption or a short title>",',
    '   "whatItShows": "<one sentence>", "explanation": "<2-4 sentences: how to read it and the idea it teaches>",',
    '   "keyTerms": ["<term>", "..."]}],',
    ' "ocrText": "<only if the page text layer above is empty or garbled: the page text you can read>"}',
    'bbox is the figure\'s box as fractions of the image (0 to 1), from the top-left corner: x, y, width, height.',
    'List every visual element a student could ask about; use "figures": [] if there are none. Don\'t list plain body text.',
  ].join('\n')
  return {
    input: turns(instructionsTurn(course), pageContextText({ ...page, vision: null }), request),
    tier: 'default',
    cache: { gcTime: 86_400_000 },
    images: 'page',
    fixture: 'vision',
  }
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

function readBbox(v: unknown): Figure['bbox'] {
  if (!Array.isArray(v) || v.length !== 4) return null
  const n = v.map(Number)
  if (n.some((x) => !Number.isFinite(x))) return null
  // Accept percentages too (some replies use 0-100).
  const scale = n.some((x) => x > 1.5) ? 100 : 1
  let [x, y, w, h] = n.map((k) => k / scale)
  x = Math.min(Math.max(x, 0), 1)
  y = Math.min(Math.max(y, 0), 1)
  w = Math.min(Math.max(w, 0), 1 - x)
  h = Math.min(Math.max(h, 0), 1 - y)
  if (w < 0.01 || h < 0.01) return null
  return [x, y, w, h]
}

/** null = invalid reply: show "Try again" and save nothing. */
export function validateVision(v: unknown): VisionResult | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const o = v as Record<string, unknown>
  const summary = str(o.summary, 2000)
  if (!summary || !Array.isArray(o.figures)) return null
  const figures: Figure[] = o.figures.slice(0, 30).flatMap((f, i): Figure[] => {
    if (!f || typeof f !== 'object') return []
    const r = f as Record<string, unknown>
    const kind = FIGURE_KINDS.includes(r.kind as FigureKind) ? (r.kind as FigureKind) : 'other'
    const whatItShows = str(r.whatItShows, 500)
    const caption = str(r.caption, 200)
    if (!whatItShows && !caption) return []
    return [
      {
        id: str(r.id, 20).replace(/[^\w-]/g, '') || `f${i + 1}`,
        kind,
        bbox: readBbox(r.bbox),
        caption,
        whatItShows,
        explanation: str(r.explanation, 2000),
        keyTerms: Array.isArray(r.keyTerms) ? r.keyTerms.map((t) => str(t, 60)).filter(Boolean).slice(0, 12) : [],
      },
    ]
  })
  // Unique ids, so overlays and explain buttons can key on them.
  const seen = new Set<string>()
  for (const f of figures) {
    while (seen.has(f.id)) f.id = `${f.id}x`
    seen.add(f.id)
  }
  const ocr = str(o.ocrText, 20_000)
  return ocr ? { summary, figures, ocrText: ocr } : { summary, figures }
}

// ---------- b: skill map for a document ----------

export interface ProposedSkill {
  name: string
  parent?: string
  pages: number[]
}

export function skillMapCall(
  course: CourseContext,
  doc: { name: string; pageCount: number; outline: Array<{ title: string; page: number }>; firstLines: string[] },
  existing: string[],
): CallSpec {
  const outline = doc.outline.length ? doc.outline.map((o) => `- ${o.title} [p.${o.page}]`).join('\n') : '(no outline)'
  const lines = doc.firstLines.map((l, i) => `p.${i + 1}: ${clip(l, 160).replace(/\n/g, ' ')}`).join('\n')
  const request = [
    `Build the skill tree for "${doc.name}" (${doc.pageCount} pages), following "Scope the skill tree".`,
    existing.length
      ? `The course map already has: ${existing.map((n) => `"${n}"`).join(', ')}. Reuse one of these exact names when a subskill is the same topic.`
      : 'The course map is empty so far.',
    'Reply with only this JSON:',
    '{"subskills": [{"name": "<short subskill name>", "parent": "<optional broader topic>", "pages": [<page numbers that teach it>]}]}',
    'Use 4-8 subskills, in dependency order (foundations first). Every page that teaches something should belong to at least one subskill.',
  ].join('\n')
  const context = [`Document: ${doc.name}`, '', 'Outline:', outline, '', 'First lines of each page:', lines].join('\n')
  return {
    input: turns(instructionsTurn(course), context, request),
    tier: 'default',
    cache: true,
    images: 'none',
    fixture: 'skillMap',
  }
}

export function validateSkillMap(v: unknown, pageCount: number): ProposedSkill[] | null {
  if (!v || typeof v !== 'object') return null
  const list = (v as { subskills?: unknown }).subskills
  if (!Array.isArray(list)) return null
  const out: ProposedSkill[] = []
  const names = new Set<string>()
  for (const s of list.slice(0, 12)) {
    if (!s || typeof s !== 'object') continue
    const r = s as Record<string, unknown>
    const name = str(r.name, 80)
    if (!name || names.has(name.toLowerCase())) continue
    names.add(name.toLowerCase())
    const pages = Array.isArray(r.pages)
      ? [...new Set(r.pages.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= pageCount))].sort((a, b) => a - b)
      : []
    const parent = str(r.parent, 80)
    out.push(parent ? { name, parent, pages } : { name, pages })
  }
  return out.length ? out : null
}

// ---------- c: explain a page, a selection or a figure ----------

export type ExplainTarget =
  | { kind: 'page' }
  | { kind: 'selection'; text: string }
  | { kind: 'figure'; figure: Figure }

export function explainCall(
  course: CourseContext,
  page: PageContext,
  target: ExplainTarget,
  opts: { deeper?: boolean; regenerate?: boolean; withImages: boolean },
): CallSpec {
  const common =
    'This is the Phase 1 explanation; the app runs the check questions separately, so end after inviting questions.'
  let request: string
  let images: CallSpec['images'] = opts.withImages ? 'page' : 'none'
  if (target.kind === 'page') {
    request = [
      `Explain page ${page.page} in depth, following "Phase 1: Explain in depth".`,
      opts.withImages ? 'The attached image is the page itself: explain its figures, tables and formulas too, not just its text.' : '',
      common,
    ].join('\n')
  } else if (target.kind === 'selection') {
    request = [
      `Explain this passage from page ${page.page} in depth, following "Phase 1: Explain in depth":`,
      '"""',
      clip(target.text, SELECTION_CHARS),
      '"""',
      opts.withImages ? 'The attached image is the whole page, for context.' : '',
      common,
    ].join('\n')
  } else {
    const f = target.figure
    images = opts.withImages ? 'page+crop' : 'none'
    request = [
      `Explain the figure ${f.id} (${f.kind}${f.caption ? `: "${f.caption}"` : ''}) on page ${page.page} fully, so nothing on it is left unexplained:`,
      'what it is and why it is on the page; how to read it; every part of it in a sensible order; the concept behind it;',
      'a small worked example traced through it; a clean re-drawn version (Mermaid diagram, table, KaTeX formula or code);',
      'common misreadings; and connections to other pages, with page citations.',
      opts.withImages
        ? 'The first attached image is the whole page; the second is the figure cropped from it. If part of it is unreadable, say so instead of guessing.'
        : 'You cannot see the figure; work from its stored description and the page text, and say what you cannot tell.',
      `Stored description: ${f.whatItShows} ${f.explanation}`.trim(),
      common,
    ].join('\n')
  }
  if (opts.deeper) request += '\nGo deeper: internals, proofs and edge cases, beyond the first explanation.'
  return {
    input: turns(instructionsTurn(course), pageContextText(page), request.replace(/\n{2,}/g, '\n')),
    tier: opts.deeper ? 'complex' : 'default',
    cache: opts.regenerate ? false : true,
    images,
    fixture: 'default',
  }
}

// ---------- f: ask about a selection (chat) ----------

export function chatCall(course: CourseContext, page: PageContext, selection: string, history: ChatTurn[], message: string): CallSpec {
  const context = [
    pageContextText(page),
    '',
    'The user selected this text on the page:',
    '"""',
    clip(selection, SELECTION_CHARS) || '(nothing selected: the question is about the page)',
    '"""',
    'Answer the user\'s questions about it. Keep answers focused; cite pages as [p.N].',
  ].join('\n')
  // Keep the last CHAT_TURNS turns; never drop the instructions or context turns.
  const recent = history.slice(-CHAT_TURNS)
  while (recent.length && recent[0].role !== 'user') recent.shift()
  return {
    input: [...turns(instructionsTurn(course), context), ...recent, { role: 'user', content: message }],
    tier: 'default',
    cache: false,
    images: 'none',
    fixture: 'chat',
  }
}

// ---------- citations ----------

/** Page numbers cited as [p.N] (also [p. N], [pp.N-M] gives N..M). */
export function citedPages(markdown: string): number[] {
  const out = new Set<number>()
  for (const m of markdown.matchAll(/\[pp?\.\s?(\d{1,4})(?:\s?[-–]\s?(\d{1,4}))?\]/g)) {
    const a = Number(m[1])
    const b = m[2] ? Number(m[2]) : a
    for (let n = a; n <= Math.min(b, a + 50); n++) out.add(n)
  }
  return [...out].sort((x, y) => x - y)
}
