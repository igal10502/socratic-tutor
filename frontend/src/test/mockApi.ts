import { vi } from 'vitest'

type Handler = (init: RequestInit | undefined, url: URL) => unknown
export type Routes = Record<string, Handler | unknown>

/**
 * Stub global fetch with a route table keyed by "METHOD /path" (path without /api,
 * query string ignored). Values are JSON bodies or functions returning one.
 */
export function mockApi(routes: Routes) {
  const calls: { method: string; path: string; init?: RequestInit }[] = []
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost')
    const method = (init?.method ?? 'GET').toUpperCase()
    const path = url.pathname.replace(/^\/api/, '')
    calls.push({ method, path, init })
    const key = `${method} ${path}`
    if (!(key in routes)) return new Response(JSON.stringify({ detail: `no mock for ${key}` }), { status: 404 })
    const value = routes[key]
    const body = typeof value === 'function' ? (value as Handler)(init, url) : value
    if (body === undefined) return new Response(null, { status: 204 })
    return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })
  })
  vi.stubGlobal('fetch', fetchMock)
  return { fetchMock, calls }
}

export const sampleCourse = {
  id: 1,
  name: 'Operating Systems',
  mode: 'exam',
  stack: null,
  deadline: null,
  teaching_language: 'auto',
  created_at: '2026-12-01T10:00:00',
  last_opened_at: null,
  document_count: 1,
  page_count: 4,
}

export const sampleDoc = {
  id: 7,
  course_id: 1,
  filename: 'lecture5.pdf',
  size_bytes: 120_000,
  page_count: 4,
  kind: 'slides',
  status: 'ready',
  pages_rendered: 4,
  pages_failed: 0,
  error: null,
  last_page: 3,
  outline: [
    { level: 1, title: 'CPU Scheduling', page: 1, source: 'heading' },
    { level: 1, title: 'Round Robin', page: 2, source: 'heading' },
    { level: 1, title: 'Gantt chart', page: 3, source: 'heading' },
  ],
  created_at: '2026-12-01T10:00:00',
  last_opened_at: null,
}

export const samplePages = [1, 2, 3, 4].map((n) => ({
  number: n,
  width: 842,
  height: 595,
  is_visual_heavy: n >= 3,
  image_url: `/documents/7/pages/${n}/image`,
  thumbnail_url: `/documents/7/pages/${n}/thumbnail`,
  error: null,
}))
