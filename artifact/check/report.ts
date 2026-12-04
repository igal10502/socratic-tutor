// Pure helpers for the platform check page: result records and the copyable report.

export type Status = 'pass' | 'fail' | 'info' | 'running' | 'not run'

export interface TestResult {
  status: Status
  ms?: number
  detail?: Record<string, unknown>
}

export const CHECK_VERSION = 'A0-1'

/** Show that an id exists without putting it in a pasted report. */
export function redactId(id: string | null | undefined): string {
  if (!id) return '(none)'
  return `${id.slice(0, 2)}… (${id.length} chars)`
}

/** Turn a thrown value (runtime rejections are plain {code, message} objects) into data. */
export function errorInfo(e: unknown): Record<string, unknown> {
  if (e && typeof e === 'object') {
    const o = e as Record<string, unknown>
    const info: Record<string, unknown> = {}
    for (const k of ['code', 'message', 'reason', 'name']) if (o[k] !== undefined) info[k] = o[k]
    if (typeof o.text === 'string') info.text = o.text.slice(0, 200)
    if (Object.keys(info).length) return info
  }
  return { message: String(e) }
}

export function formatReport(env: Record<string, unknown>, results: Record<string, TestResult>, at: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  const local = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}`
  return JSON.stringify({ check: 'studydesk-platform', version: CHECK_VERSION, at: local, env, results }, null, 2)
}
