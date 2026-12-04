// Records kept in the Platform store (SPEC.md 8) and the functions that read and
// write them. Everything read back is coerced field by field: stored data is
// untrusted text, never markup, and old rows may miss newer fields.
import type { Store, StoreDoc } from '../platform/types.ts'

export type Mode = 'course' | 'exam' | 'interview' | 'lab' | 'cram'
export const MODES: Mode[] = ['course', 'exam', 'interview', 'lab', 'cram']
export type DocumentKind = 'slides' | 'textbook' | 'lab' | 'exam'
const KINDS: DocumentKind[] = ['slides', 'textbook', 'lab', 'exam']

export interface OutlineItem {
  level: number
  title: string
  page: number
  source: 'toc' | 'heading'
}

export interface Course {
  id: string
  name: string
  mode: Mode
  /** YYYY-MM-DD, local date. */
  deadline: string | null
  /** 'auto' = follow the language the user writes in (DA-4). */
  teachingLanguage: string
  createdAt: number
  lastOpenedAt: number | null
}

export interface StudyDoc {
  id: string
  courseId: string
  filename: string
  /** The assets id; the bytes are served at /_blob/<assetId>. */
  assetId: string
  sizeBytes: number
  pageCount: number
  kind: DocumentKind
  outline: OutlineItem[]
  /** Pages flagged visual-heavy at upload (1-based). */
  visualPages: number[]
  lastPage: number
  createdAt: number
  lastOpenedAt: number | null
  /** PROMPT_VERSION.skillMap of the last skill map built from this document, if any. */
  skillMapVersion?: string
  /** Set when the stored PDF was converted from another file type in the browser. */
  source?: SourceKind
}

export type SourceKind = 'pptx' | 'docx' | 'image' | 'text' | 'markdown'
const SOURCES: SourceKind[] = ['pptx', 'docx', 'image', 'text', 'markdown']

/** A pointer to one page of one document. */
export interface PageRef {
  doc: string
  n: number
}

/** One subskill of a course's skill map (SPEC.md 8). Levels are set only by code (A3). */
export interface Skill {
  /** Key suffix: `skill_<courseId>_<slug>`. */
  slug: string
  courseId: string
  name: string
  parent: string | null
  pages: PageRef[]
  level: number
  streak: number
  failsByKind: Record<string, number>
  /** Engine state (tutor/engine.ts): the current streak includes an adversarial pass. */
  adversarialInStreak: boolean
  /** Spaced review (level 3+): interval 0-3 = 1, 3, 7, 14 days; due is a local date. */
  review: { intervalIndex: number; due: string } | null
  /** Highest level reached, so a skill that dropped gets reviewed first. */
  peakLevel: number
  updatedAt: number
}

/** One answered check question (SPEC.md 8). */
export interface Attempt {
  id: string
  courseId: string
  skillSlug: string
  question: string
  kind: string
  targetLevel: number
  isReview: boolean
  answer: string
  verdict: 'correct' | 'partial' | 'wrong' | 'revealed' | 'skipped'
  hintRung: number
  feedback: string
  levelBefore: number
  levelAfter: number
  at: number
}

/** A logged misconception (SPEC.md 8): open until the user closes it. */
export interface Mistake {
  id: string
  courseId: string
  skillSlug: string
  question: string
  answer: string
  misconception: string
  pages: PageRef[]
  open: boolean
  at: number
}

export type HighlightColor = 'yellow' | 'green' | 'blue' | 'pink'
export const HIGHLIGHT_COLORS: HighlightColor[] = ['yellow', 'green', 'blue', 'pink']

/** A highlight and/or a personal note on a page (F-15). No highlight: rects is empty. */
export interface Note {
  id: string
  docId: string
  page: number
  /** The highlighted text ('' for a note on the page as a whole). */
  quote: string
  note: string
  color: HighlightColor
  /** Highlight boxes as fractions of the page: [x, y, w, h]. */
  rects: Array<[number, number, number, number]>
  createdAt: number
  updatedAt: number
}

/** A finished final assessment (F-20). */
export interface AssessmentRecord {
  id: string
  courseId: string
  score: number
  total: number
  topGaps: string[]
  /** The copyable report text. */
  report: string
  at: number
}

export type AidKind = 'flashcards' | 'cheatSheet' | 'practice'

/** The latest study aid of each kind for a course (F-21); `data` is validated on read. */
export interface AidRecord {
  courseId: string
  kind: AidKind
  data: unknown
  at: number
}

/** Cached per-page results (D-12: written only when there is something to store). */
export interface PageRecord {
  docId: string
  n: number
  /** Call (a) result, validated; see tutor/calls.ts. */
  vision: unknown
  promptVersion: string
}

export const courseKey = (id: string) => `course_${id}`
export const docKey = (id: string) => `doc_${id}`
export const skillKey = (courseId: string, slug: string) => `skill_${courseId}_${slug}`
export const pageKey = (docId: string, n: number) => `page_${docId}_${n}`

/**
 * A key-safe slug for a skill name: ASCII letters/digits/hyphens, plus a short hash
 * so names in other scripts (Hebrew) and near-duplicates stay distinct and stable.
 */
export function skillSlug(name: string): string {
  const norm = name.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ')
  let h = 0x811c9dc5
  for (const ch of norm) {
    h ^= ch.codePointAt(0)!
    h = Math.imul(h, 0x01000193) >>> 0
  }
  const ascii = norm
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
  return `${ascii ? `${ascii}-` : ''}${h.toString(16).padStart(8, '0')}`
}

const str = (v: unknown, fallback = '') => (typeof v === 'string' ? v : fallback)
const num = (v: unknown, fallback = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)
const numOrNull = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export function newId(): string {
  return crypto.randomUUID()
}

function readOutline(v: unknown): OutlineItem[] {
  if (!Array.isArray(v)) return []
  return v.flatMap((o): OutlineItem[] => {
    if (!o || typeof o !== 'object') return []
    const r = o as Record<string, unknown>
    const title = str(r.title).trim()
    const page = Math.floor(num(r.page))
    if (!title || page < 1) return []
    return [
      {
        level: Math.min(Math.max(Math.floor(num(r.level, 1)), 1), 6),
        title: title.slice(0, 200),
        page,
        source: r.source === 'toc' ? 'toc' : 'heading',
      },
    ]
  })
}

export function readCourse(id: string, d: StoreDoc): Course {
  const deadline = str(d.deadline)
  return {
    id,
    name: str(d.name, 'Untitled course').slice(0, 200),
    mode: MODES.includes(d.mode as Mode) ? (d.mode as Mode) : 'course',
    deadline: DATE_RE.test(deadline) ? deadline : null,
    teachingLanguage: str(d.teachingLanguage, 'auto'),
    createdAt: num(d.createdAt),
    lastOpenedAt: numOrNull(d.lastOpenedAt),
  }
}

export function readDoc(id: string, d: StoreDoc): StudyDoc {
  const pageCount = Math.max(0, Math.floor(num(d.pageCount)))
  return {
    id,
    courseId: str(d.courseId),
    filename: str(d.filename, 'document.pdf').slice(0, 300),
    assetId: str(d.assetId),
    sizeBytes: num(d.sizeBytes),
    pageCount,
    kind: KINDS.includes(d.kind as DocumentKind) ? (d.kind as DocumentKind) : 'textbook',
    outline: readOutline(d.outline),
    visualPages: Array.isArray(d.visualPages)
      ? d.visualPages.filter((n): n is number => typeof n === 'number' && n >= 1 && n <= pageCount)
      : [],
    lastPage: Math.min(Math.max(1, Math.floor(num(d.lastPage, 1))), Math.max(1, pageCount)),
    createdAt: num(d.createdAt),
    lastOpenedAt: numOrNull(d.lastOpenedAt),
    ...(typeof d.skillMapVersion === 'string' ? { skillMapVersion: d.skillMapVersion } : {}),
    ...(SOURCES.includes(d.source as SourceKind) ? { source: d.source as SourceKind } : {}),
  }
}

export function readSkill(slug: string, d: StoreDoc): Skill {
  const pages = Array.isArray(d.pages)
    ? d.pages.flatMap((p): PageRef[] => {
        const r = (p ?? {}) as Record<string, unknown>
        const n = Math.floor(num(r.n))
        return typeof r.doc === 'string' && n >= 1 ? [{ doc: r.doc, n }] : []
      })
    : []
  const fails: Record<string, number> = {}
  if (d.failsByKind && typeof d.failsByKind === 'object') {
    for (const [k, v] of Object.entries(d.failsByKind as Record<string, unknown>)) if (typeof v === 'number') fails[k] = v
  }
  const parent = str(d.parent).slice(0, 80)
  return {
    slug,
    courseId: str(d.courseId),
    name: str(d.name, 'Untitled').slice(0, 80),
    parent: parent || null,
    pages,
    level: Math.min(Math.max(Math.floor(num(d.level)), 0), 5),
    streak: Math.max(0, Math.floor(num(d.streak))),
    failsByKind: fails,
    adversarialInStreak: d.adversarialInStreak === true,
    review: readReview(d.review),
    peakLevel: Math.min(Math.max(Math.floor(num(d.peakLevel, num(d.level))), 0), 5),
    updatedAt: num(d.updatedAt),
  }
}

function readReview(v: unknown): Skill['review'] {
  if (!v || typeof v !== 'object') return null
  const r = v as Record<string, unknown>
  const due = str(r.due)
  if (!DATE_RE.test(due)) return null
  return { intervalIndex: Math.min(Math.max(Math.floor(num(r.intervalIndex)), 0), 3), due }
}

const VERDICTS = ['correct', 'partial', 'wrong', 'revealed', 'skipped'] as const

export function readAttempt(id: string, d: StoreDoc): Attempt {
  return {
    id,
    courseId: str(d.courseId),
    skillSlug: str(d.skillSlug),
    question: str(d.question).slice(0, 4000),
    kind: str(d.kind),
    targetLevel: Math.floor(num(d.targetLevel)),
    isReview: d.isReview === true,
    answer: str(d.answer).slice(0, 6000),
    verdict: VERDICTS.includes(d.verdict as Attempt['verdict']) ? (d.verdict as Attempt['verdict']) : 'wrong',
    hintRung: Math.floor(num(d.hintRung)),
    feedback: str(d.feedback).slice(0, 6000),
    levelBefore: Math.floor(num(d.levelBefore)),
    levelAfter: Math.floor(num(d.levelAfter)),
    at: num(d.at),
  }
}

export function readNote(id: string, d: StoreDoc): Note {
  const frac = (v: unknown) => Math.min(1, Math.max(0, num(v)))
  const rects = Array.isArray(d.rects)
    ? d.rects.flatMap((r): Note['rects'] => (Array.isArray(r) && r.length === 4 ? [[frac(r[0]), frac(r[1]), frac(r[2]), frac(r[3])]] : [])).slice(0, 60)
    : []
  return {
    id,
    docId: str(d.docId),
    page: Math.max(1, Math.floor(num(d.page, 1))),
    quote: str(d.quote).slice(0, 4000),
    note: str(d.note).slice(0, 10_000),
    color: HIGHLIGHT_COLORS.includes(d.color as HighlightColor) ? (d.color as HighlightColor) : 'yellow',
    rects,
    createdAt: num(d.createdAt),
    updatedAt: num(d.updatedAt),
  }
}

export function readMistake(id: string, d: StoreDoc): Mistake {
  return {
    id,
    courseId: str(d.courseId),
    skillSlug: str(d.skillSlug),
    question: str(d.question).slice(0, 4000),
    answer: str(d.answer).slice(0, 6000),
    misconception: str(d.misconception, 'Misconception').slice(0, 200),
    pages: Array.isArray(d.pages)
      ? d.pages.flatMap((p): PageRef[] => {
          const r = (p ?? {}) as Record<string, unknown>
          return typeof r.doc === 'string' && num(r.n) >= 1 ? [{ doc: r.doc, n: Math.floor(num(r.n)) }] : []
        })
      : [],
    open: d.open !== false,
    at: num(d.at),
  }
}

/** A sortable, unique id suffix for time-ordered records. */
export function timeId(now = Date.now()): string {
  return `${now.toString(36).padStart(9, '0')}-${Math.random().toString(36).slice(2, 8)}`
}

const body = <T extends { id: string }>(r: T): StoreDoc => {
  const { id: _id, ...rest } = r
  return rest as unknown as StoreDoc
}

export const repo = (store: Store) => ({
  async listCourses(): Promise<Course[]> {
    const rows = await store.list('course')
    return rows
      .map(([k, d]) => readCourse(k.slice('course_'.length), d))
      .sort((a, b) => (b.lastOpenedAt ?? b.createdAt) - (a.lastOpenedAt ?? a.createdAt))
  },
  async getCourse(id: string): Promise<Course | null> {
    const d = await store.get(courseKey(id))
    return d ? readCourse(id, d) : null
  },
  saveCourse: (c: Course) => store.put(courseKey(c.id), body(c)),

  /** Every document, or one course's, oldest first. */
  async listDocs(courseId?: string): Promise<StudyDoc[]> {
    const rows = await store.list('doc')
    return rows
      .map(([k, d]) => readDoc(k.slice('doc_'.length), d))
      .filter((d) => !courseId || d.courseId === courseId)
      .sort((a, b) => a.createdAt - b.createdAt || a.filename.localeCompare(b.filename) || (a.id < b.id ? -1 : 1))
  },
  async getDoc(id: string): Promise<StudyDoc | null> {
    const d = await store.get(docKey(id))
    return d ? readDoc(id, d) : null
  },
  saveDoc: (d: StudyDoc) => store.put(docKey(d.id), body(d)),
  deleteDoc: (id: string) => store.delete(docKey(id)),
  deleteCourse: (id: string) => store.delete(courseKey(id)),

  /** A course's skill map, in the order the subskills were first proposed. */
  async listSkills(courseId: string): Promise<Skill[]> {
    const prefix = `skill_${courseId}_`
    const rows = await store.list('skill')
    return rows
      .filter(([k]) => k.startsWith(prefix))
      .map(([k, d]) => ({ skill: readSkill(k.slice(prefix.length), d), order: num(d.order) }))
      .sort((a, b) => a.order - b.order)
      .map((r) => r.skill)
  },
  saveSkill: (s: Skill, order: number) => {
    const { slug: _slug, ...rest } = s
    return store.put(skillKey(s.courseId, s.slug), { ...rest, order } as unknown as StoreDoc)
  },
  deleteSkill: (courseId: string, slug: string) => store.delete(skillKey(courseId, slug)),

  async getPage(docId: string, n: number): Promise<PageRecord | null> {
    const d = await store.get(pageKey(docId, n))
    if (!d) return null
    return { docId, n, vision: d.vision ?? null, promptVersion: str(d.promptVersion) }
  },
  savePage: (p: PageRecord) => store.put(pageKey(p.docId, p.n), { ...p } as unknown as StoreDoc),
  /** Every stored page record of a document (vision results, text read from scans). */
  async listPages(docId: string): Promise<PageRecord[]> {
    const prefix = `page_${docId}_`
    return (await store.list('page'))
      .filter(([k]) => k.startsWith(prefix))
      .map(([k, d]) => ({ docId, n: Math.floor(num(Number(k.slice(prefix.length)))), vision: d.vision ?? null, promptVersion: str(d.promptVersion) }))
      .filter((p) => p.n >= 1)
  },
  /** Page rows of a document, for deleting them with it. */
  async listPageKeys(docId: string): Promise<string[]> {
    const rows = await store.list('page')
    return rows.map(([k]) => k).filter((k) => k.startsWith(`page_${docId}_`))
  },
  deleteKey: (key: string) => store.delete(key),

  saveAttempt: (a: Attempt) => {
    const { id, ...rest } = a
    return store.put(`attempt_${a.courseId}_${id}`, rest as unknown as StoreDoc)
  },
  async listAttempts(courseId: string): Promise<Attempt[]> {
    const prefix = `attempt_${courseId}_`
    return (await store.list('attempt')).filter(([k]) => k.startsWith(prefix)).map(([k, d]) => readAttempt(k.slice(prefix.length), d))
  },
  saveMistake: (m: Mistake) => {
    const { id, ...rest } = m
    return store.put(`mistake_${m.courseId}_${id}`, rest as unknown as StoreDoc)
  },
  async listMistakes(courseId: string): Promise<Mistake[]> {
    const prefix = `mistake_${courseId}_`
    return (await store.list('mistake')).filter(([k]) => k.startsWith(prefix)).map(([k, d]) => readMistake(k.slice(prefix.length), d))
  },

  saveAssessment: (a: AssessmentRecord) => {
    const { id, ...rest } = a
    return store.put(`assessment_${a.courseId}_${id}`, rest as unknown as StoreDoc)
  },
  /** Newest first. */
  async listAssessments(courseId: string): Promise<AssessmentRecord[]> {
    const prefix = `assessment_${courseId}_`
    return (await store.list('assessment'))
      .filter(([k]) => k.startsWith(prefix))
      .map(([k, d]) => ({
        id: k.slice(prefix.length),
        courseId,
        score: num(d.score),
        total: Math.max(0, Math.floor(num(d.total))),
        topGaps: Array.isArray(d.topGaps) ? d.topGaps.filter((g): g is string => typeof g === 'string').slice(0, 3) : [],
        report: str(d.report).slice(0, 20_000),
        at: num(d.at),
      }))
      .sort((a, b) => b.at - a.at)
  },
  saveAid: (a: AidRecord) => store.put(`aid_${a.courseId}_${a.kind}`, { ...a } as unknown as StoreDoc),
  async getAid(courseId: string, kind: AidKind): Promise<AidRecord | null> {
    const d = await store.get(`aid_${courseId}_${kind}`)
    return d ? { courseId, kind, data: d.data ?? null, at: num(d.at) } : null
  },

  saveNote: (n: Note) => {
    const { id, ...rest } = n
    return store.put(`note_${n.docId}_${id}`, rest as unknown as StoreDoc)
  },
  deleteNote: (n: Note) => store.delete(`note_${n.docId}_${n.id}`),
  async listNotes(docId: string): Promise<Note[]> {
    const prefix = `note_${docId}_`
    return (await store.list('note')).filter(([k]) => k.startsWith(prefix)).map(([k, d]) => readNote(k.slice(prefix.length), d))
  },
  /** Note rows of a document, for deleting them with it. */
  async listNoteKeys(docId: string): Promise<string[]> {
    return (await store.list('note')).map(([k]) => k).filter((k) => k.startsWith(`note_${docId}_`))
  },
})

export type Repo = ReturnType<typeof repo>
