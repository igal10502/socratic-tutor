// Typed client for the StudyDesk API. All calls go through the Vite proxy at /api.

export const API_BASE = '/api'

export interface Health {
  status: 'ok'
  version: string
  db: { ok: boolean; sqlite_version: string; fts5: boolean }
  tutor_prompt_loaded: boolean
  model: string
  api_key_configured: boolean
}

async function getJson<T>(path: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(`${API_BASE}${path}`, init)
  if (!resp.ok) throw new Error(`${resp.status} ${resp.statusText} on ${path}`)
  return (await resp.json()) as T
}

export const api = {
  health: (signal?: AbortSignal) => getJson<Health>('/health', { signal }),
}
