import type { IngestMode, IngestResult } from './extract.ts'

export type IngestErrorCode = 'password' | 'no_pages' | 'too_many_pages' | 'invalid_pdf' | 'failed'

export interface IngestRequest {
  bytes: ArrayBuffer
  filename: string
  mode: IngestMode
}

/**
 * Tag on every message we post. The pdf.js worker bundle, once imported into our
 * worker, also registers itself on the same port and posts its own handshake
 * messages; anything without this tag is ignored.
 */
export const TAG = 'studydesk-ingest'

export type IngestMessage = { tag: typeof TAG } & (
  | { type: 'progress'; done: number; total: number }
  | { type: 'done'; result: IngestResult }
  | { type: 'error'; code: IngestErrorCode; message: string }
)

export function isIngestMessage(m: unknown): m is IngestMessage {
  return !!m && typeof m === 'object' && (m as { tag?: unknown }).tag === TAG
}

export function errorFrom(e: unknown): { code: IngestErrorCode; message: string } {
  const o = (e ?? {}) as { code?: unknown; name?: unknown; message?: unknown }
  const message = typeof o.message === 'string' ? o.message : String(e)
  if (o.code === 'no_pages' || o.code === 'too_many_pages' || o.code === 'password' || o.code === 'invalid_pdf') {
    return { code: o.code, message }
  }
  if (o.name === 'PasswordException') return { code: 'password', message: 'This PDF is password-protected.' }
  if (o.name === 'InvalidPDFException') return { code: 'invalid_pdf', message: 'This file is not a readable PDF.' }
  return { code: 'failed', message }
}
