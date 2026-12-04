import { describe, expect, it } from 'vitest'
import { traceCall, type CourseContext, type PageContext } from './calls.ts'
import { JSON_FIXTURES } from '../platform/dev/fixtures/index.ts'
import { MAX_STEPS, pendingQuestion, startTracer, stepTracer, tracerScore, validateTrace, type Trace } from './tracer.ts'

const raw = (JSON_FIXTURES.trace as (s: string) => unknown)('page trace')
const trace = validateTrace(raw)!

describe('step-through traces (F-24, F-37)', () => {
  it('validates a trace and drops what it cannot use', () => {
    expect(trace.steps).toHaveLength(5)
    expect(trace.language).toBe('python')
    expect(trace.steps[1].question?.answer).toBe(0)
    const messy = validateTrace({
      title: '',
      code: 'a\nb',
      steps: [
        { explain: 'one', line: 9, state: [{ name: 'x', value: 1 }, { value: 'no name' }], changed: ['x', 'ghost'], question: { prompt: 'p', choices: ['a', 'b'], answer: 0 } },
        { explain: 'two', line: 2, region: [0.5, 0.5, 0.9, 0.9], question: { prompt: 'p', choices: ['only one'], answer: 0 } },
        { explain: '' },
        'junk',
      ],
    })!
    expect(messy.title).toBe('Step through')
    expect(messy.steps).toHaveLength(2)
    expect(messy.steps[0]).toMatchObject({ line: null, state: [{ name: 'x', value: '1' }], changed: ['x'], question: null }) // the first step is never a prediction
    expect(messy.steps[1]).toMatchObject({ line: 2, region: [0.5, 0.5, 0.5, 0.5], question: null })
    expect(validateTrace({ steps: [{ explain: 'only one' }] })).toBeNull()
    expect(validateTrace({ steps: Array.from({ length: 60 }, (_, i) => ({ explain: `s${i}` })) })!.steps).toHaveLength(MAX_STEPS)
  })

  it('asks for the prediction before showing the step, then lets the user go on', () => {
    let s = startTracer()
    expect(pendingQuestion(trace, s)?.prompt).toBe('Which job runs first?')
    expect(stepTracer(trace, s, { type: 'next' })).toBe(s) // blocked until predicted
    s = stepTracer(trace, s, { type: 'answer', choice: 1 })
    expect(pendingQuestion(trace, s)).toBeNull()
    s = stepTracer(trace, s, { type: 'next' })
    expect(s.step).toBe(1)
    s = stepTracer(trace, s, { type: 'next' })
    expect(s.step).toBe(2)
    s = stepTracer(trace, s, { type: 'answer', choice: 1 })
    s = stepTracer(trace, s, { type: 'next' })
    s = stepTracer(trace, s, { type: 'next' })
    expect(s.step).toBe(4)
    expect(stepTracer(trace, s, { type: 'next' })).toBe(s) // the end
    expect(tracerScore(trace, s)).toEqual({ right: 1, asked: 2 })
    // Going back is free; jumping ahead past an open prediction is not.
    expect(stepTracer(trace, s, { type: 'back' }).step).toBe(3)
    expect(stepTracer(trace, startTracer(), { type: 'goto', step: 3 }).step).toBe(0)
    expect(stepTracer(trace, s, { type: 'restart' })).toEqual(startTracer())
  })

  it('can skip a prediction without counting it', () => {
    let s = stepTracer(trace, startTracer(), { type: 'skip' })
    s = stepTracer(trace, s, { type: 'next' })
    expect(s.step).toBe(1)
    expect(tracerScore(trace, s)).toEqual({ right: 0, asked: 0 })
  })

  it('sends the page, or the page and the figure, and asks for regions only for figures', () => {
    const course: CourseContext = { name: 'OS', mode: 'course', teachingLanguage: 'auto', levels: [] }
    const page: PageContext = { docName: 'L5.pdf', page: 5, pageCount: 12, text: 'Round robin', vision: null }
    const pageSpec = traceCall(course, page, { kind: 'page' }, true)
    expect(pageSpec).toMatchObject({ images: 'page', cache: true, fixture: 'trace' })
    expect(pageSpec.input.at(-1)!.content).toContain('"region" is null')
    const fig = { id: 'f1', kind: 'diagram' as const, bbox: [0, 0, 1, 1] as [number, number, number, number], caption: 'Queue', whatItShows: '', explanation: '', keyTerms: [] }
    const figSpec = traceCall(course, page, { kind: 'figure', figure: fig }, true)
    expect(figSpec.images).toBe('page+crop')
    expect(figSpec.input.at(-1)!.content).toContain('the process shown in the diagram f1 ("Queue")')
    expect(traceCall(course, page, { kind: 'selection', text: 'x = 1' }, false)).toMatchObject({ images: 'none' })
    // The figure fixture has a region per step.
    const figTrace = validateTrace((JSON_FIXTURES.trace as (s: string) => unknown)(figSpec.input.at(-1)!.content)) as Trace
    expect(figTrace.steps.every((st) => st.region)).toBe(true)
  })
})
