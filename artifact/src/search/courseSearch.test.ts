import { describe, expect, it } from 'vitest'
import { JSON_FIXTURES } from '../platform/dev/fixtures/index.ts'
import { meaningSearchCall, validateMeaning, type CourseContext } from '../tutor/calls.ts'
import { gatherCandidates, pageExcerpt, queryTerms, wordSearch, type DocIndex } from './courseSearch.ts'
import { indexFromTexts } from './docIndex.ts'

const docs: DocIndex[] = [
  {
    docId: 'a',
    docName: 'Lecture 5.pdf',
    index: indexFromTexts([
      { number: 1, text: 'Process states: ready, running, waiting. A process waits for I/O in the waiting state.' },
      { number: 2, text: 'Round robin scheduling gives each process a quantum.' },
      { number: 3, text: 'Exam logistics and grading.' },
    ]),
  },
  {
    docId: 'b',
    docName: 'Chapter 7.docx',
    index: indexFromTexts([
      { number: 1, text: 'Deadlock: processes waiting for each other forever.' },
      { number: 2, text: 'מצב המתנה: התהליך מחכה לקלט/פלט.' },
    ]),
  },
]

describe('course search (F-25)', () => {
  it('keeps the content words of a question, stemmed a little', () => {
    // "I/O" splits into single letters, which say nothing.
    expect(queryTerms('What happens when a process waits for I/O?')).toEqual(['process', 'wait'])
    expect(queryTerms('scheduling algorithms processes class')).toEqual(['schedul', 'algori', 'proces', 'class'])
    // Hebrew final letters fold like the index does (ך → כ).
    expect(queryTerms('מה קורה כשתהליך מחכה')).toEqual(['קורה', 'כשתהליכ', 'מחכה'])
  })

  it('finds pages with every word across documents', () => {
    expect(wordSearch(docs, 'waiting').map((h) => h.id)).toEqual(['d0p1', 'd1p1'])
    expect(wordSearch(docs, 'quantum process')[0]).toMatchObject({ id: 'd0p2', docName: 'Lecture 5.pdf', page: 2 })
  })

  it('gathers candidates that share any word, the most shared first', () => {
    const c = gatherCandidates(docs, 'What happens when a process waits for I/O?')
    expect(c[0]).toMatchObject({ id: 'd0p1', matched: 2 })
    expect(c.map((x) => x.id)).toContain('d1p1')
    expect(c.map((x) => x.id)).not.toContain('d0p3')
    expect(c[0].snippet).toContain('process')
    expect(gatherCandidates(docs, 'the and of')).toEqual([])
    expect(gatherCandidates(docs, 'process', 1)).toHaveLength(1)
    expect(pageExcerpt(docs[0].index, 2, 20)).toBe('Round robin scheduli…')
  })

  it('asks one call to rank the candidates and keeps only real ids', () => {
    const course: CourseContext = { name: 'OS', mode: 'course', teachingLanguage: 'auto', levels: [] }
    const spec = meaningSearchCall(course, 'waiting for I/O', [{ id: 'd0p1', docName: 'Lecture 5.pdf', page: 1, text: 'Process states' }])
    expect(spec).toMatchObject({ tier: 'quick', cache: true, images: 'none', fixture: 'meaning' })
    expect(spec.input[1].content).toContain('[d0p1] Lecture 5.pdf, p.1: Process states')
    const ids = new Set(['d0p1', 'd1p1'])
    expect(
      validateMeaning({ results: [{ id: 'd1p1', reason: 'waiting' }, { id: 'zz', reason: 'made up' }, { id: 'd1p1', reason: 'again' }, 'junk'], note: '' }, ids),
    ).toEqual({ results: [{ id: 'd1p1', reason: 'waiting' }], note: null })
    expect(validateMeaning({ results: 'no' }, ids)).toBeNull()
    // The dev mock reads the candidates back out of the request.
    const mock = (JSON_FIXTURES.meaning as (s: string) => unknown)(spec.input.map((t) => t.content).join('\n\n'))
    expect(validateMeaning(mock, ids)?.results.map((r) => r.id)).toEqual(['d0p1'])
  })
})
