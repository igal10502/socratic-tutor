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
}

export const courseKey = (id: string) => `course_${id}`
export const docKey = (id: string) => `doc_${id}`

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
  }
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
})

export type Repo = ReturnType<typeof repo>
