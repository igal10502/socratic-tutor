// Course-wide search (F-25): words across every document of a course, and the
// candidate pages for "search by meaning", where one Claude call then ranks them.
// An artifact has no embeddings service, so meaning comes from Claude reading the
// best word-matched pages. Pure, apart from the PageIndex instances it is given.
import { makeSnippet, normalise, tokenize, type PageIndex } from './index.ts'

/** Words that say nothing about the topic (English and Hebrew). */
export const STOPWORDS = new Set(
  (
    'a an and are as at be but by can do does for from how i if in into is it its me my of on or so than that the their them then there these this to ' +
    'was what when where which who why will with you your about after before between does during explain happens mean means use used using vs ' +
    'של את על עם זה זו מה איך למה כל או גם לא יש אם הוא היא הם הן אני אתה מי כי אבל רק עוד כמו אחרי לפני בין מתי איפה'
  )
    .split(' ')
    .map(normalise),
)

/**
 * Content words of a query, normalised, with a crude stem (each is then matched
 * as a prefix): a plural "s" goes ("waits" finds "waiting"), and long words lose
 * their ending ("scheduling" finds "schedule").
 */
export function queryTerms(query: string): string[] {
  const out: string[] = []
  for (const w of tokenize(query)) {
    if (w.length < 2 || STOPWORDS.has(w)) continue
    const base = w.length > 4 && /[a-z]s$/.test(w) && !w.endsWith('ss') ? w.slice(0, -1) : w
    const stem = base.length > 7 ? base.slice(0, Math.max(6, base.length - 3)) : base
    if (!out.includes(stem)) out.push(stem)
  }
  return out
}

export interface DocIndex {
  docId: string
  docName: string
  index: PageIndex
}

export interface Candidate {
  /** Short id for the prompt, e.g. "d2p14". */
  id: string
  docId: string
  docName: string
  page: number
  /** How many query terms the page contains. */
  matched: number
  score: number
  snippet: string
}

/** Every page with all the words (the reader's search), across documents, in document then page order. */
export function wordSearch(indexes: DocIndex[], query: string, limit = 200): Candidate[] {
  const out: Candidate[] = []
  indexes.forEach((d, di) => {
    for (const h of d.index.search(query)) out.push({ id: `d${di}p${h.page}`, docId: d.docId, docName: d.docName, page: h.page, matched: 1, score: h.score, snippet: h.snippet })
  })
  return out.slice(0, limit)
}

/**
 * Candidate pages for ranking by meaning: pages containing any content word of
 * the query (each word as a prefix), best first by how many words they contain,
 * then by how often. At most `max`.
 */
export function gatherCandidates(indexes: DocIndex[], query: string, max = 30): Candidate[] {
  const terms = queryTerms(query)
  const byPage = new Map<string, Candidate>()
  indexes.forEach((d, di) => {
    for (const t of terms) {
      for (const h of d.index.search(t)) {
        const id = `d${di}p${h.page}`
        const c = byPage.get(id) ?? { id, docId: d.docId, docName: d.docName, page: h.page, matched: 0, score: 0, snippet: '' }
        c.matched += 1
        c.score += h.score
        byPage.set(id, c)
      }
    }
  })
  const ranked = [...byPage.values()].sort((a, b) => b.matched - a.matched || b.score - a.score || a.id.localeCompare(b.id)).slice(0, max)
  for (const c of ranked) {
    const text = indexes.find((x) => x.docId === c.docId)!.index.pageText(c.page)
    const flat = normalise(text)
    const t = terms.find((x) => flat.includes(x))
    c.snippet = makeSnippet(text, t ? [t] : [])
  }
  return ranked
}

/** A page's text for the prompt: whitespace folded, cut to `max` characters. */
export function pageExcerpt(index: PageIndex, page: number, max = 700): string {
  const t = index.pageText(page).replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max)}…` : t
}
