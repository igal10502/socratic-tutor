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
  question: 'question-2',
  grade: 'grade-1',
  assess: 'assess-1',
  trace: 'trace-1',
  meaning: 'meaning-1',
  aids: 'aids-1',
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
  images: 'none' | 'page' | 'page+crop' | 'photo'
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
    ' "ocrText": "<only if the page text layer above is empty or garbled (a scan or a photo): all the text you can read, in reading order, in its own languages (Hebrew stays Hebrew, English stays English)>"}',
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
  /** An area the user dragged a box around (F-32): [x, y, w, h] as fractions of the page. */
  | { kind: 'region'; bbox: [number, number, number, number] }
  /** After a wrong check answer: re-explain what was missed (skill: Phase 2, step 4). */
  | { kind: 'missed'; skill: string; question: string; answer: string; feedback: string }

/** F-19 "explain again" and "example": the same target, asked differently. */
export type ExplainAngle = 'different' | 'example'

export function explainCall(
  course: CourseContext,
  page: PageContext,
  target: ExplainTarget,
  opts: { deeper?: boolean; regenerate?: boolean; withImages: boolean; angle?: ExplainAngle },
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
  } else if (target.kind === 'missed') {
    request = [
      `The user answered a check question on "${target.skill}" and missed part of it. Following "Phase 2: Check understanding", step 4,`,
      'say briefly what was right, then re-explain the specific part they missed from a different angle than the course material uses.',
      'Question:',
      '"""',
      clip(target.question, SELECTION_CHARS),
      '"""',
      'Their answer:',
      '"""',
      clip(target.answer, SELECTION_CHARS) || '(no answer)',
      '"""',
      `Feedback they were given: ${clip(target.feedback, 1500)}`,
      'Do not ask a new question; the app asks the next one.',
    ].join('\n')
  } else if (target.kind === 'region') {
    images = opts.withImages ? 'page+crop' : 'none'
    request = [
      `The user drew a box around part of page ${page.page}. Explain what is inside the box in depth, following "Phase 1: Explain in depth",`,
      'scoped to that area: what it shows, how to read it, the idea behind it, a small worked example, and how it connects to the rest of the page.',
      opts.withImages
        ? 'The first attached image is the whole page; the second is the boxed area cropped from it. If part of it is unreadable, say so instead of guessing.'
        : 'You cannot see the area; say so, and explain the page text instead.',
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
  if (opts.angle === 'different')
    request += '\nExplain it again from a different angle than before and than the course material: a new analogy or intuition, a different order, a different example.'
  else if (opts.angle === 'example')
    request += '\nOnly give one more fully worked example of this, different from the ones in the material and in an earlier explanation, traced step by step. Then stop.'
  if (opts.deeper) request += '\nGo deeper: internals, proofs and edge cases, beyond the first explanation.'
  else if (course.mode === 'cram' && target.kind !== 'missed')
    request += '\nCram mode (the exam is close): keep it condensed: the core idea, one worked example, and the pitfalls that cost points.'
  return {
    input: turns(instructionsTurn(course), pageContextText(page), request.replace(/\n{2,}/g, '\n')),
    tier: opts.deeper ? 'complex' : 'default',
    cache: opts.regenerate || opts.angle ? false : true,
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

// ---------- d: check question ----------

/** What the drill kinds ask for (skill: "Drill types"). */
export const DRILL_HELP: Record<string, string> = {
  define: 'state the definition precisely, in the course’s terms',
  restate: 'restate the core idea in their own words',
  'predict-output': 'predict the output of a short program',
  trace: 'trace variable values line by line',
  'state-table': 'fill in a state table step by step',
  'diagram-next-step': 'say what a diagram or structure looks like after the next step',
  'fill-missing-line': 'fill in one missing line of code',
  parsons: 'reorder shuffled lines of code into a working program (Parsons problem)',
  'fix-bug': 'find and fix one planted bug',
  extend: 'extend working code by one feature',
  'write-from-spec': 'write the code from a short specification',
  'big-o': 'state and justify the time and space complexity',
  'edge-cases': 'list the edge cases before coding',
  'tests-first': 'write the tests first',
  'subtle-bug': 'find a subtle bug (concurrency, overflow, aliasing, off-by-one, empty input)',
  'breaking-input': 'write the input that breaks a given solution',
  'compare-designs': 'compare two designs and defend one against a counter-argument',
  'loop-invariant': 'prove correctness with a loop invariant',
  'label-it': 'name the labelled parts of a figure and what each does',
  'read-the-chart': 'read values and the trend from a chart or table',
  'predict-then-reveal': 'predict the next step of the process a figure shows',
  'spot-the-problem': 'find what is wrong or missing in a figure',
}

export interface QuestionRequest {
  skill: string
  level: number
  targetLevel: number
  kind: string
  adversarial: boolean
  isReview: boolean
  /** Excerpts of the pages that teach the skill: [page number, text]. */
  pages: Array<[number, string]>
  docName: string
  /** Questions already asked this session on this skill (don't repeat them). */
  asked: string[]
  /** Open misconceptions on this skill (a question may probe one). */
  misconceptions: string[]
  /** A logged misconception this question revisits (F-16): a correct answer closes it. */
  revisit?: string | null
  /** F-35: a visual question about this figure (the page and its crop are attached). */
  figure?: { page: number; kind: string; caption: string; whatItShows: string } | null
}

export interface CheckQuestion {
  question: string
  expected: string
  rubric: string
  /** Hint ladder: nudge, pointer, partial (the reveal is `expected`). */
  hints: string[]
}

export function questionCall(course: CourseContext, r: QuestionRequest): CallSpec {
  const excerpt = r.pages.map(([n, t]) => `[p.${n}]\n${clip(t, 2000)}`).join('\n\n')
  const context = [`Document: ${r.docName}`, `Subskill: ${r.skill} (current level ${r.level}/5)`, '', 'Course material:', '"""', clip(excerpt, PAGE_TEXT_CHARS) || '(no text)', '"""'].join('\n')
  const request = [
    `Write ONE check question for the subskill "${r.skill}", following "Phase 2: Check understanding".`,
    `Drill type: ${r.kind} (${DRILL_HELP[r.kind] ?? r.kind}). Target level: ${r.targetLevel}/5 on the skill's scale.`,
    r.adversarial ? 'This is the adversarial question level 5 requires: make it genuinely tricky.' : '',
    r.isReview ? 'This is an interleaved review question on an earlier subskill.' : '',
    'Test understanding, not memory: change the values, names or scenario from the material. Never include the answer in the question.',
    r.asked.length ? `Don't repeat these earlier questions:\n${r.asked.map((q) => `- ${clip(q, 200).replace(/\n/g, ' ')}`).join('\n')}` : '',
    r.revisit
      ? `This question revisits a misconception the user had: "${r.revisit}". Ask a fresh question that would expose it if they still hold it.`
      : r.misconceptions.length
        ? `Open misconceptions to probe if it fits: ${r.misconceptions.map((m) => `"${m}"`).join(', ')}.`
        : '',
    course.mode === 'cram' ? 'Cram mode: a short, rapid-fire question in the style of a past exam paper.' : '',
    r.figure
      ? `This is a visual question about the ${r.figure.kind} on page ${r.figure.page}${r.figure.caption ? ` ("${r.figure.caption}")` : ''}: the first attached image is the page, the second is the figure, and the user sees the figure next to the question. Ask about what the figure shows; don't describe it in a way that gives the answer away. If part of it is unreadable, ask about another part.`
      : '',
    'Reply with only this JSON:',
    '{"question": "<markdown; include only the code or visual the question needs>",',
    ' "expected": "<the model answer, markdown>",',
    ' "rubric": "<what a fully correct answer must contain>",',
    ' "hints": ["<nudge: where to look>", "<pointer: the concept or invariant involved>", "<partial: a smaller analogous example worked through>"]}',
  ]
    .filter(Boolean)
    .join('\n')
  return { input: turns(instructionsTurn(course), context, request), tier: 'default', cache: false, images: r.figure ? 'page+crop' : 'none', fixture: 'question' }
}

export function validateQuestion(v: unknown): CheckQuestion | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const o = v as Record<string, unknown>
  const question = str(o.question, 4000)
  const expected = str(o.expected, 6000)
  if (!question || !expected) return null
  const hints = Array.isArray(o.hints) ? o.hints.map((h) => str(h, 1500)).filter(Boolean).slice(0, 3) : []
  return { question, expected, rubric: str(o.rubric, 2000), hints }
}

// ---------- e: grade an answer ----------

export interface GradeReply {
  verdict: 'correct' | 'partial' | 'wrong'
  misconception: string | null
  feedback: string
}

export function gradeCall(
  course: CourseContext,
  r: { skill: string; kind: string; question: string; expected: string; rubric: string; answer: string; hintsUsed: number; photo?: boolean },
): CallSpec {
  const request = [
    `Grade the user's answer to this check question on "${r.skill}" (drill: ${r.kind}).`,
    course.mode === 'exam' ? 'Grade like a strict exam marker and say what would lose points.' : 'Be encouraging but honest: name what was right before what was wrong, and never call a wrong answer right.',
    'Question:',
    '"""',
    clip(r.question, 4000),
    '"""',
    'Model answer:',
    '"""',
    clip(r.expected, 4000),
    '"""',
    `Rubric: ${clip(r.rubric, 2000) || '(match the model answer in substance)'}`,
    `Hints the user saw: ${r.hintsUsed}.`,
    'User answer:',
    '"""',
    clip(r.answer, 6000) || (r.photo ? '(see the photo)' : '(empty)'),
    '"""',
    r.photo
      ? 'The answer includes a photo of their hand-drawn work (attached): read it as part of the answer. If part of it is unreadable, say which part in the feedback and grade only what you can read.'
      : '',
    'Reply with only this JSON:',
    '{"verdict": "correct|partial|wrong", "misconception": "<only when wrong: the mistaken belief, one short phrase>", "feedback": "<markdown: what was right, what was wrong or missing>"}',
  ]
    .filter(Boolean)
    .join('\n')
  // A photo needs a model that reads handwriting well: the default tier, not quick.
  return { input: turns(instructionsTurn(course), request), tier: r.photo ? 'default' : 'quick', cache: false, images: r.photo ? 'photo' : 'none', fixture: 'grade' }
}

export function validateGrade(v: unknown): GradeReply | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const o = v as Record<string, unknown>
  const verdict = typeof o.verdict === 'string' ? o.verdict.trim().toLowerCase() : ''
  if (verdict !== 'correct' && verdict !== 'partial' && verdict !== 'wrong') return null
  const feedback = str(o.feedback, 6000)
  if (!feedback) return null
  const misconception = verdict === 'wrong' ? str(o.misconception, 160) || null : null
  return { verdict, misconception, feedback }
}

// ---------- search by meaning (F-25) ----------

export interface MeaningCandidate {
  id: string
  docName: string
  page: number
  text: string
}

export interface MeaningReply {
  results: Array<{ id: string; reason: string }>
  note: string | null
}

/** One call ranks the word-matched candidate pages by what they mean for the query. */
export function meaningSearchCall(course: CourseContext, query: string, candidates: MeaningCandidate[]): CallSpec {
  const pages = candidates.map((c) => `[${c.id}] ${c.docName}, p.${c.page}: ${c.text}`).join('\n\n')
  const request = [
    `The user searched this course for: "${clip(query, 300)}".`,
    'The pages above were found by matching words. Pick the ones that actually answer or explain what the user is looking for, best first, at most 8,',
    "and give each a short reason (one line, in the user's language) saying what on that page matches. Leave out pages that only share words.",
    'If none fits, return no results and a "note" suggesting what to search for instead.',
    'Reply with only this JSON: {"results": [{"id": "d0p4", "reason": "..."}], "note": null}',
  ].join('\n')
  return {
    input: turns(instructionsTurn(course), `Candidate pages:\n"""\n${pages || '(none)'}\n"""`, request),
    tier: 'quick',
    cache: true,
    images: 'none',
    fixture: 'meaning',
  }
}

export function validateMeaning(v: unknown, ids: Set<string>): MeaningReply | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const o = v as Record<string, unknown>
  if (!Array.isArray(o.results)) return null
  const seen = new Set<string>()
  const results = o.results.flatMap((r) => {
    if (!r || typeof r !== 'object') return []
    const id = str((r as Record<string, unknown>).id, 40)
    if (!ids.has(id) || seen.has(id)) return []
    seen.add(id)
    return [{ id, reason: str((r as Record<string, unknown>).reason, 300) }]
  })
  return { results: results.slice(0, 8), note: str(o.note, 400) || null }
}

// ---------- step-through tracers (F-24, F-37) ----------

export type TraceTarget = { kind: 'page' } | { kind: 'selection'; text: string } | { kind: 'figure'; figure: Figure }

export function traceCall(course: CourseContext, page: PageContext, target: TraceTarget, withImages: boolean): CallSpec {
  const what =
    target.kind === 'figure'
      ? `the process shown in the ${target.figure.kind} ${target.figure.id}${target.figure.caption ? ` ("${target.figure.caption}")` : ''} on page ${page.page}`
      : target.kind === 'selection'
        ? `this passage from page ${page.page}:\n"""\n${clip(target.text, SELECTION_CHARS)}\n"""`
        : `the main algorithm or process on page ${page.page}`
  const request = [
    `Make an interactive step-through trace of ${what}.`,
    'Use the course notation and the concrete values from the material; if there are none, pick a small example. 6 to 15 steps, one action each.',
    'If it is code or pseudocode, put it in "code" (at most 30 lines) and give each step the 1-based "line" it runs; otherwise "code" is "" and "line" is null.',
    '"state" is what to show after the step (variables, the queue, the stack, the table…, at most 8 entries), and "changed" lists the names that changed.',
    target.kind === 'figure'
      ? '"region" is the part of the figure this step is about, as fractions [x, y, w, h] of the second attached image (the cropped figure), top-left origin.'
      : '"region" is null.',
    'Before about every second or third step (never the first), add a "question" asking the user to predict that step: 3 or 4 short choices, the index of the right one, and why.',
    'Reply with only this JSON:',
    '{"title": "...", "code": "...", "language": "python|c|java|pseudo|…", "steps": [{"label": "t = 0", "explain": "<markdown>", "state": [{"name": "...", "value": "..."}], "changed": ["..."], "line": 3, "region": [0.1, 0.2, 0.3, 0.2], "question": {"prompt": "...", "choices": ["...", "..."], "answer": 0, "why": "..."}}]}',
  ].join('\n')
  const images: CallSpec['images'] = !withImages ? 'none' : target.kind === 'figure' ? 'page+crop' : 'page'
  return { input: turns(instructionsTurn(course), pageContextText(page), request), tier: 'default', cache: true, images, fixture: 'trace' }
}

// ---------- draw the question (F-19 "draw") ----------

export function drawCall(course: CourseContext, r: { skill: string; question: string }): CallSpec {
  const request = [
    `Draw the setup of this check question on "${r.skill}" so it is easier to think about (skill: "draw"):`,
    'one small Mermaid diagram, table or trace that uses the exact names and values from the question,',
    'plus one sentence saying what it shows. Do not answer the question or hint at the answer.',
    'Question:',
    '"""',
    clip(r.question, 4000),
    '"""',
  ].join('\n')
  return { input: turns(instructionsTurn(course), request), tier: 'quick', cache: true, images: 'none', fixture: 'draw' }
}

// ---------- final assessment (F-20) ----------

export interface AssessQuestionRequest {
  skill: string
  level: number
  targetLevel: number
  kind: string
  adversarial: boolean
  visual: boolean
}

export interface AssessQuestion {
  question: string
  expected: string
  rubric: string
}

/** One call writes every question, in plan order (each still shown one at a time). */
export function assessQuestionsCall(course: CourseContext, items: AssessQuestionRequest[], material: string): CallSpec {
  const list = items
    .map(
      (q, i) =>
        `${i + 1}. Subskill "${q.skill}" (level ${q.level}/5) · drill: ${q.kind} (${DRILL_HELP[q.kind] ?? q.kind}) · target level ${q.targetLevel}/5` +
        (q.adversarial ? ' · adversarial: genuinely tricky' : '') +
        (q.visual ? ' · include a small visual to interpret (a Mermaid diagram, a table, a trace or code)' : ''),
    )
    .join('\n')
  const request = [
    `Write the final assessment, following "Final assessment": ${items.length} questions, exactly in this order:`,
    list,
    'No hints. Test understanding, not memory: change values, names and scenarios from the material. Never put the answer in a question.',
    course.mode === 'exam' ? 'Write them in the style of an exam paper for this course.' : '',
    `Reply with only this JSON: {"questions": [{"question": "<markdown>", "expected": "<the model answer, markdown>", "rubric": "<what a fully correct answer must contain>"}]} with ${items.length} entries.`,
  ]
    .filter(Boolean)
    .join('\n')
  return { input: turns(instructionsTurn(course), `Course material by subskill:\n"""\n${material}\n"""`, request), tier: 'default', cache: false, images: 'none', fixture: 'assessQuestions' }
}

export function validateAssessQuestions(v: unknown, count: number): AssessQuestion[] | null {
  const qs = v && typeof v === 'object' && Array.isArray((v as Record<string, unknown>).questions) ? ((v as Record<string, unknown>).questions as unknown[]) : null
  if (!qs || qs.length < count) return null
  const out = qs.slice(0, count).map((q) => {
    const o = (q ?? {}) as Record<string, unknown>
    return { question: str(o.question, 4000), expected: str(o.expected, 6000), rubric: str(o.rubric, 2000) }
  })
  return out.every((q) => q.question && q.expected) ? out : null
}

export interface AssessGradeItem {
  skill: string
  kind: string
  question: string
  expected: string
  rubric: string
  /** '' = skipped. */
  answer: string
}

export interface AssessGrade {
  results: Array<{ verdict: 'correct' | 'partial' | 'wrong'; misconception: string | null; feedback: string }>
  topGaps: string[]
  examEstimate: string | null
}

/** One call grades every answer at the end (skill: "Grade each answer only after all are done"). */
export function assessGradeCall(course: CourseContext, items: AssessGradeItem[]): CallSpec {
  const body = items
    .map((q, i) =>
      [
        `## Question ${i + 1} · ${q.skill} (${q.kind})`,
        clip(q.question, 3000),
        `Model answer: ${clip(q.expected, 3000)}`,
        `Rubric: ${clip(q.rubric, 1500) || '(match the model answer in substance)'}`,
        'User answer:',
        '"""',
        clip(q.answer, 4000) || '(skipped)',
        '"""',
      ].join('\n'),
    )
    .join('\n\n')
  const request = [
    `Grade all ${items.length} answers of the final assessment. A skipped answer is wrong.`,
    course.mode === 'exam' ? 'Grade like a strict exam marker; in examEstimate, estimate how these answers would be marked and what loses points.' : 'Be honest: never call a wrong answer right.',
    'Reply with only this JSON:',
    `{"results": [{"verdict": "correct|partial|wrong", "misconception": "<only when wrong: the mistaken belief, one short phrase>", "feedback": "<markdown, 1-3 sentences>"}] (${items.length} entries, in order),`,
    ' "topGaps": ["<the 3 most important gaps, each one sentence>"],',
    ` "examEstimate": ${course.mode === 'exam' ? '"<markdown: estimated marks and what loses points>"' : 'null'}}`,
  ].join('\n')
  return { input: turns(instructionsTurn(course), body, request), tier: 'default', cache: false, images: 'none', fixture: 'assessGrade' }
}

export function validateAssessGrade(v: unknown, count: number): AssessGrade | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const o = v as Record<string, unknown>
  if (!Array.isArray(o.results) || o.results.length < count) return null
  const results: AssessGrade['results'] = []
  for (const r of o.results.slice(0, count)) {
    const g = validateGrade(r) ?? (r && typeof r === 'object' ? validateGrade({ ...(r as object), feedback: '—' }) : null)
    if (!g) return null
    results.push(g)
  }
  const topGaps = Array.isArray(o.topGaps) ? o.topGaps.map((g) => str(g, 300)).filter(Boolean).slice(0, 3) : []
  return { results, topGaps, examEstimate: str(o.examEstimate, 3000) || null }
}

// ---------- study aids (F-21) ----------

export interface Flashcard {
  front: string
  back: string
  skill: string
}

export interface PracticeProblem {
  skill: string
  level: number
  problem: string
  answer: string
}

const aidsIntro = (material: string) => `Course material by subskill:\n"""\n${material}\n"""`

export function flashcardsCall(course: CourseContext, material: string, misconceptions: string[]): CallSpec {
  const request = [
    'Make flashcards for this course, following "Session end" (study aids): 15-25 cards.',
    'Favour the subskills with the lowest levels, the definitions, invariants, complexities and pitfalls that exams test, and any open misconception below.',
    misconceptions.length ? `Open misconceptions: ${misconceptions.map((m) => `"${m}"`).join(', ')}.` : '',
    'Front: a short question or term. Back: a short, exact answer (markdown; KaTeX for math). Keep code identifiers and technical terms in English.',
    'Reply with only this JSON: {"cards": [{"front": "...", "back": "...", "skill": "<subskill name>"}]}',
  ]
    .filter(Boolean)
    .join('\n')
  return { input: turns(instructionsTurn(course), aidsIntro(material), request), tier: 'default', cache: false, images: 'none', fixture: 'flashcards' }
}

export function validateFlashcards(v: unknown): Flashcard[] | null {
  const cards = v && typeof v === 'object' && Array.isArray((v as Record<string, unknown>).cards) ? ((v as Record<string, unknown>).cards as unknown[]) : null
  if (!cards) return null
  const out = cards
    .map((c) => {
      const o = (c ?? {}) as Record<string, unknown>
      return { front: str(o.front, 500), back: str(o.back, 1500), skill: str(o.skill, 120) }
    })
    .filter((c) => c.front && c.back)
    .slice(0, 60)
  return out.length ? out : null
}

export function cheatSheetCall(course: CourseContext, material: string, misconceptions: string[]): CallSpec {
  const request = [
    'Write a one-page cheat sheet for this course, following "Session end" (study aids): definitions, key formulas and complexities, small key diagrams (Mermaid) or tables, and the gotchas.',
    course.mode === 'cram' || course.mode === 'exam' ? 'End with "5 things most likely to cost points".' : '',
    misconceptions.length ? `Address these open misconceptions: ${misconceptions.map((m) => `"${m}"`).join(', ')}.` : '',
    'Dense and scannable: short headings, bullets, page citations [p.N] where useful. Markdown only, no preamble.',
  ]
    .filter(Boolean)
    .join('\n')
  return { input: turns(instructionsTurn(course), aidsIntro(material), request), tier: 'default', cache: false, images: 'none', fixture: 'cheatSheet' }
}

export function practiceCall(course: CourseContext, material: string): CallSpec {
  const request = [
    'Write 5-8 practice problems for the next session, following "Session end" (study aids): each on one subskill, at that subskill\'s next level, mixing drill types.',
    'Problems must not contain their solutions. Give each answer separately; the app hides the answers until asked.',
    'Reply with only this JSON: {"problems": [{"skill": "<subskill name>", "level": <target level 1-5>, "problem": "<markdown>", "answer": "<markdown: the worked answer>"}]}',
  ].join('\n')
  return { input: turns(instructionsTurn(course), aidsIntro(material), request), tier: 'default', cache: false, images: 'none', fixture: 'practice' }
}

export function validatePractice(v: unknown): PracticeProblem[] | null {
  const ps = v && typeof v === 'object' && Array.isArray((v as Record<string, unknown>).problems) ? ((v as Record<string, unknown>).problems as unknown[]) : null
  if (!ps) return null
  const out = ps
    .map((p) => {
      const o = (p ?? {}) as Record<string, unknown>
      const level = typeof o.level === 'number' ? Math.min(5, Math.max(1, Math.round(o.level))) : 1
      return { skill: str(o.skill, 120), level, problem: str(o.problem, 4000), answer: str(o.answer, 6000) }
    })
    .filter((p) => p.problem && p.answer)
    .slice(0, 12)
  return out.length ? out : null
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
