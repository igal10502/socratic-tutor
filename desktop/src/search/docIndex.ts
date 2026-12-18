// One search index per open document, built from text re-extracted on open (page
// text is never stored, SPEC.md 5). Built once per page load and shared between
// mounts of the search panel.
import { ingestPdf, type IngestFailure } from '../ingest/index.ts'
import { PageIndex } from './index.ts'

interface Entry {
  promise: Promise<PageIndex>
  progress: { done: number; total: number }
  listeners: Set<(p: { done: number; total: number }) => void>
}

const entries = new Map<string, Entry>()

/**
 * Text Claude read from scanned pages (F-22), per document key and page. Pages
 * without a text layer are indexed with it, and the tutor uses it as page text.
 */
const readTexts = new Map<string, Map<number, string>>()

export function rememberPageText(key: string, page: number, text: string): void {
  if (!text.trim()) return
  let m = readTexts.get(key)
  if (!m) {
    m = new Map()
    readTexts.set(key, m)
  }
  m.set(page, text)
  const e = entries.get(key)
  if (e) void e.promise.then((idx) => !idx.pageText(page).trim() && idx.add(page, text)).catch(() => undefined)
}

export function rememberedPageText(key: string, page: number): string | undefined {
  return readTexts.get(key)?.get(page)
}

const withRead = (key: string, pages: Array<{ number: number; text: string }>) =>
  pages.map((p) => (p.text.trim() ? p : { number: p.number, text: rememberedPageText(key, p.number) ?? p.text }))

export function indexFromTexts(pages: Array<{ number: number; text: string }>): PageIndex {
  const idx = new PageIndex()
  for (const p of pages) idx.add(p.number, p.text)
  return idx
}

/** Seed the cache when the texts are already at hand (e.g. after a full ingest). */
export function primeIndex(key: string, pages: Array<{ number: number; text: string }>): void {
  if (entries.has(key)) return
  entries.set(key, {
    promise: Promise.resolve(indexFromTexts(withRead(key, pages))),
    progress: { done: pages.length, total: pages.length },
    listeners: new Set(),
  })
}

export function getIndex(
  key: string,
  bytes: ArrayBuffer,
  filename: string,
  onProgress?: (p: { done: number; total: number }) => void,
): Promise<PageIndex> {
  let entry = entries.get(key)
  if (!entry) {
    const e: Entry = { progress: { done: 0, total: 0 }, listeners: new Set(), promise: Promise.resolve(new PageIndex()) }
    e.promise = ingestPdf(bytes, filename, 'text', {
      onProgress: (done, total) => {
        e.progress = { done, total }
        for (const l of e.listeners) l(e.progress)
      },
    }).then(
      (r) => indexFromTexts(withRead(key, r.pages)),
      (err: IngestFailure) => {
        entries.delete(key) // allow a manual retry
        throw err
      },
    )
    entries.set(key, e)
    entry = e
  }
  const current = entry
  if (onProgress) {
    current.listeners.add(onProgress)
    onProgress(current.progress)
    void current.promise.finally(() => current.listeners.delete(onProgress)).catch(() => undefined)
  }
  return current.promise
}
