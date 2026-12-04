// Typed client for the StudyDesk API. All calls go through the Vite proxy at /api.

export const API_BASE = '/api'

export type Mode = 'course' | 'exam' | 'interview' | 'lab' | 'cram'
export const MODES: Mode[] = ['course', 'exam', 'interview', 'lab', 'cram']
export type DocumentKind = 'slides' | 'textbook' | 'lab' | 'exam'
export type DocumentStatus = 'queued' | 'processing' | 'ready' | 'failed'

export interface Health {
  status: 'ok'
  version: string
  db: { ok: boolean; sqlite_version: string; fts5: boolean }
  tutor_prompt_loaded: boolean
  model: string
  api_key_configured: boolean
}

export interface Course {
  id: number
  name: string
  mode: Mode
  stack: string | null
  deadline: string | null // YYYY-MM-DD
  teaching_language: string
  created_at: string
  last_opened_at: string | null
  document_count: number
  page_count: number
}

export interface CourseInput {
  name?: string
  mode?: Mode
  deadline?: string | null
}

export interface OutlineItem {
  level: number
  title: string
  page: number
  source: 'toc' | 'heading'
}

export interface StudyDocument {
  id: number
  course_id: number
  filename: string
  size_bytes: number
  page_count: number
  kind: DocumentKind
  status: DocumentStatus
  pages_rendered: number
  pages_failed: number
  error: string | null
  last_page: number
  outline: OutlineItem[]
  created_at: string
  last_opened_at: string | null
}

export interface UploadResult {
  documents: StudyDocument[]
  rejected: { filename: string; reason: string }[]
}

export interface PageSummary {
  number: number
  width: number
  height: number
  is_visual_heavy: boolean
  image_url: string | null
  thumbnail_url: string | null
  error: string | null
}

export interface PageDetail extends PageSummary {
  text: string
  image_count: number
  drawing_count: number
  vision_status: string
}

export interface SearchHit {
  document_id: number
  page: number
  snippet: string // highlights wrapped in \u0002 … \u0003
}

export class ApiError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(`${API_BASE}${path}`, init)
  if (!resp.ok) {
    let detail = resp.statusText
    try {
      const body = await resp.json()
      if (typeof body?.detail === 'string') detail = body.detail
    } catch {
      /* not JSON */
    }
    throw new ApiError(resp.status, `${resp.status} ${detail}`)
  }
  if (resp.status === 204) return undefined as T
  return (await resp.json()) as T
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

/** Backend-relative URL (e.g. /documents/1/pages/2/image) -> URL the browser can load. */
export const assetUrl = (path: string) => `${API_BASE}${path}`

export const api = {
  health: (signal?: AbortSignal) => request<Health>('/health', { signal }),

  listCourses: () => request<Course[]>('/courses'),
  getCourse: (id: number) => request<Course>(`/courses/${id}`),
  createCourse: (body: CourseInput & { name: string }) =>
    request<Course>('/courses', json('POST', body)),
  updateCourse: (id: number, body: CourseInput) =>
    request<Course>(`/courses/${id}`, json('PATCH', body)),
  deleteCourse: (id: number) => request<void>(`/courses/${id}`, { method: 'DELETE' }),

  listDocuments: (courseId: number) => request<StudyDocument[]>(`/courses/${courseId}/documents`),
  uploadDocuments: (courseId: number, files: File[]) => {
    const form = new FormData()
    for (const file of files) form.append('files', file, file.name)
    return request<UploadResult>(`/courses/${courseId}/documents`, { method: 'POST', body: form })
  },

  getDocument: (id: number) => request<StudyDocument>(`/documents/${id}`),
  updateDocument: (id: number, body: { last_page?: number; kind?: DocumentKind }) =>
    request<StudyDocument>(`/documents/${id}`, json('PATCH', body)),
  deleteDocument: (id: number) => request<void>(`/documents/${id}`, { method: 'DELETE' }),
  documentFileUrl: (id: number) => `${API_BASE}/documents/${id}/file`,
  listPages: (id: number) => request<PageSummary[]>(`/documents/${id}/pages`),
  getPage: (id: number, page: number) => request<PageDetail>(`/documents/${id}/pages/${page}`),
  searchDocument: (id: number, q: string, signal?: AbortSignal) =>
    request<SearchHit[]>(`/documents/${id}/search?q=${encodeURIComponent(q)}`, { signal }),
}
