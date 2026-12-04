// In-memory search over one document's pages (F-03), built when the reader opens a
// document. Same query rules as the backend's FTS5 search (backend/app/tutor/
// retrieval.py): every word must match, the last word as a prefix. Snippets mark
// hits with \u0002 … \u0003, as components/Snippet.tsx expects.

export const HL_START = '\u0002'
export const HL_END = '\u0003'

export interface SearchHit {
  page: number
  snippet: string
  score: number
}

const WORD_RE = /[\p{L}\p{N}]+/gu

const FINAL_FORMS: Record<string, string> = { 'ך': 'כ', 'ם': 'מ', 'ן': 'נ', 'ף': 'פ', 'ץ': 'צ' }

/**
 * Lowercase, compatibility-normalised, Latin accents and Hebrew points removed, and
 * Hebrew final letters folded (so "תהליך" prefix-matches "תהליכים").
 */
export function normalise(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-֑ͯ-ׇ]/g, '')
    .replace(/[ךםןףץ]/g, (c) => FINAL_FORMS[c])
    .toLowerCase()
}

export function tokenize(text: string): string[] {
  return normalise(text).match(WORD_RE) ?? []
}

export class PageIndex {
  private readonly postings = new Map<string, Map<number, number>>() // token -> page -> count
  private readonly texts = new Map<number, string>()
  private sortedTokens: string[] | null = null

  add(page: number, text: string): void {
    this.texts.set(page, text)
    for (const t of tokenize(text)) {
      let pages = this.postings.get(t)
      if (!pages) {
        pages = new Map()
        this.postings.set(t, pages)
      }
      pages.set(page, (pages.get(page) ?? 0) + 1)
    }
    this.sortedTokens = null
  }

  get size(): number {
    return this.texts.size
  }

  /** The indexed text of one page ("" if unknown). */
  pageText(page: number): string {
    return this.texts.get(page) ?? ""
  }

  private tokensWithPrefix(prefix: string): string[] {
    this.sortedTokens ??= [...this.postings.keys()].sort()
    const all = this.sortedTokens
    let lo = 0
    let hi = all.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (all[mid] < prefix) lo = mid + 1
      else hi = mid
    }
    const out: string[] = []
    for (let i = lo; i < all.length && all[i].startsWith(prefix); i++) out.push(all[i])
    return out
  }

  /** Pages matching every word (last word as a prefix), best first, then by page. */
  search(query: string, limit = 50): SearchHit[] {
    const words = tokenize(query)
    if (words.length === 0) return []
    let result: Map<number, number> | null = null
    words.forEach((w, i) => {
      const tokens = i === words.length - 1 ? this.tokensWithPrefix(w) : this.postings.has(w) ? [w] : []
      const pages = new Map<number, number>()
      for (const t of tokens) for (const [p, c] of this.postings.get(t)!) pages.set(p, (pages.get(p) ?? 0) + c)
      if (result === null) result = pages
      else {
        const next = new Map<number, number>()
        for (const [p, c] of result as Map<number, number>) if (pages.has(p)) next.set(p, c + pages.get(p)!)
        result = next
      }
    })
    const scored = [...(result ?? new Map<number, number>()).entries()]
      .sort((a, b) => b[1] - a[1] || a[0] - b[0])
      .slice(0, limit)
    return scored.map(([page, score]) => ({ page, score, snippet: makeSnippet(this.texts.get(page) ?? '', words) }))
  }
}

/**
 * A short excerpt around the first hit with every hit marked. Matching runs on the
 * normalised text, so offsets are mapped back word by word to the original text.
 */
export function makeSnippet(text: string, words: string[], radius = 60): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  const spans: Array<[number, number]> = []
  for (const m of flat.matchAll(WORD_RE)) {
    const token = normalise(m[0])
    const hit = words.some((w, i) => (i === words.length - 1 ? token.startsWith(w) : token === w))
    if (hit) spans.push([m.index, m.index + m[0].length])
  }
  if (spans.length === 0) return flat.slice(0, radius * 2) + (flat.length > radius * 2 ? '…' : '')
  let start = Math.max(0, spans[0][0] - radius)
  let end = Math.min(flat.length, spans[0][1] + radius)
  // Snap to word boundaries.
  if (start > 0) start = flat.indexOf(' ', start) + 1 || start
  if (end < flat.length) {
    const sp = flat.lastIndexOf(' ', end)
    if (sp > spans[0][1]) end = sp
  }
  let out = start > 0 ? '…' : ''
  let pos = start
  for (const [s, e] of spans) {
    if (s < start || e > end) continue
    out += flat.slice(pos, s) + HL_START + flat.slice(s, e) + HL_END
    pos = e
  }
  out += flat.slice(pos, end) + (end < flat.length ? '…' : '')
  return out
}
