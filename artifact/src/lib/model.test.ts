import { describe, expect, it } from 'vitest'
import { createClaudePlatform } from '../platform/claudePlatform.ts'
import { createDevPlatform } from '../platform/devPlatform.ts'
import { memoryKV } from '../platform/kv.ts'
import { fakeRuntime } from '../test/fakeRuntime.ts'
import { newId, readCourse, readDoc, readSkill, repo, timeId, type Course, type StudyDoc } from './model.ts'

const course = (over: Partial<Course> = {}): Course => ({
  id: newId(),
  name: 'Operating Systems',
  mode: 'exam',
  deadline: '2027-01-20',
  teachingLanguage: 'auto',
  createdAt: 1000,
  lastOpenedAt: null,
  ...over,
})

const doc = (courseId: string, over: Partial<StudyDoc> = {}): StudyDoc => ({
  id: newId(),
  courseId,
  filename: 'lecture1.pdf',
  assetId: 'a'.repeat(32),
  sizeBytes: 1234,
  pageCount: 10,
  kind: 'slides',
  outline: [{ level: 1, title: 'Intro', page: 1, source: 'toc' }],
  visualPages: [2, 5],
  lastPage: 1,
  createdAt: 2000,
  lastOpenedAt: null,
  ...over,
})

describe.each([
  ['dev mock', () => createDevPlatform({ storeKV: memoryKV(), fileKV: memoryKV(), latencyMs: 0 })],
  ['claude.ai (fake runtime)', () => createClaudePlatform(fakeRuntime())],
])('repo on %s', (_name, make) => {
  it('round-trips courses and documents', async () => {
    const r = repo((await make()).store)
    const c1 = course({ createdAt: 1 })
    const c2 = course({ name: 'Networks', createdAt: 2, lastOpenedAt: 50 })
    await r.saveCourse(c1)
    await r.saveCourse(c2)
    expect(await r.getCourse(c1.id)).toEqual(c1)
    expect((await r.listCourses()).map((c) => c.name)).toEqual(['Networks', 'Operating Systems'])

    const d1 = doc(c1.id, { createdAt: 5 })
    const d2 = doc(c1.id, { filename: 'b.pdf', createdAt: 6 })
    const d3 = doc(c2.id)
    for (const d of [d2, d1, d3]) await r.saveDoc(d)
    expect((await r.listDocs(c1.id)).map((d) => d.filename)).toEqual(['lecture1.pdf', 'b.pdf'])
    expect(await r.listDocs()).toHaveLength(3)
    expect(await r.getDoc(d1.id)).toEqual(d1)

    await r.saveDoc({ ...d1, lastPage: 7 })
    expect((await r.getDoc(d1.id))?.lastPage).toBe(7)

    await r.deleteDoc(d1.id)
    expect(await r.getDoc(d1.id)).toBeNull()
    await r.deleteCourse(c2.id)
    expect(await r.listCourses()).toHaveLength(1)
  })
})

describe('check records', () => {
  it('stores attempts, mistakes and the engine fields of a skill', async () => {
    const r = repo((await createDevPlatform({ storeKV: memoryKV(), fileKV: memoryKV(), latencyMs: 0 })).store)
    const at = 1_700_000_000_000
    await r.saveAttempt({
      id: timeId(at),
      courseId: 'c1',
      skillSlug: 'rr',
      question: 'Q',
      kind: 'trace',
      targetLevel: 2,
      isReview: false,
      answer: 'A',
      verdict: 'correct',
      hintRung: 1,
      feedback: 'F',
      levelBefore: 1,
      levelAfter: 1,
      at,
    })
    await r.saveMistake({ id: timeId(at), courseId: 'c1', skillSlug: 'rr', question: 'Q', answer: 'A', misconception: 'M', pages: [{ doc: 'd', n: 2 }], open: true, at })
    await r.saveMistake({ id: timeId(at + 1), courseId: 'c2', skillSlug: 'x', question: 'Q', answer: 'A', misconception: 'other course', pages: [], open: true, at })
    expect(await r.listAttempts('c1')).toMatchObject([{ verdict: 'correct', hintRung: 1, levelBefore: 1 }])
    expect((await r.listMistakes('c1')).map((m) => m.misconception)).toEqual(['M'])
    const skill = readSkill('rr', { name: 'RR', level: 3, streak: 1, adversarialInStreak: true, review: { intervalIndex: 1, due: '2026-12-07' }, peakLevel: 4 })
    expect(skill).toMatchObject({ level: 3, adversarialInStreak: true, review: { intervalIndex: 1, due: '2026-12-07' }, peakLevel: 4 })
    expect(readSkill('x', { level: 2, review: { due: 'soon' } })).toMatchObject({ review: null, peakLevel: 2 })
    expect(timeId(at) < timeId(at + 1000)).toBe(true)
  })
})

describe('reading stored records', () => {
  it('coerces bad or missing fields instead of trusting them', () => {
    const c = readCourse('x', { name: 42, mode: 'party', deadline: '20 Jan', createdAt: 'yesterday' })
    expect(c).toMatchObject({ name: 'Untitled course', mode: 'course', deadline: null, createdAt: 0, lastOpenedAt: null })
    const d = readDoc('y', {
      pageCount: 4,
      lastPage: 99,
      visualPages: [0, 2, 9, 'x'],
      outline: [{ title: '<b>T</b>', page: 2, level: 9 }, { title: '', page: 1 }, 'junk'],
      kind: 'novel',
    })
    expect(d.lastPage).toBe(4)
    expect(d.visualPages).toEqual([2])
    expect(d.outline).toEqual([{ level: 6, title: '<b>T</b>', page: 2, source: 'heading' }])
    expect(d.kind).toBe('textbook')
  })
})
