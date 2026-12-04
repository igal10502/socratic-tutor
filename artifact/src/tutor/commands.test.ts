import { describe, expect, it } from 'vitest'
import { fitSize } from '../lib/photo.ts'
import { drawCall, explainCall, gradeCall, questionCall, type CourseContext, type PageContext, type QuestionRequest } from './calls.ts'
import { chooseVisualKind, isVisualTurn, VISUAL_DRILLS } from './engine.ts'

const course: CourseContext = { name: 'OS', mode: 'course', teachingLanguage: 'auto', levels: [] }
const page: PageContext = { docName: 'L5.pdf', page: 4, pageCount: 12, text: 'Round robin', vision: null }
const last = (s: { input: Array<{ content: string }> }) => s.input.at(-1)!.content

describe('F-19 commands', () => {
  it('explains again from another angle, or with one more example, never from the cache', () => {
    const different = explainCall(course, page, { kind: 'page' }, { withImages: true, angle: 'different' })
    expect(different.cache).toBe(false)
    expect(last(different)).toContain('from a different angle')
    const example = explainCall(course, page, { kind: 'page' }, { withImages: true, angle: 'example' })
    expect(last(example)).toContain('one more fully worked example')
    expect(explainCall(course, page, { kind: 'page' }, { withImages: true }).cache).toBe(true)
  })

  it('draws a question without answering it', () => {
    const spec = drawCall(course, { skill: 'Round robin', question: 'Order of P1, P2, P3?' })
    expect(spec).toMatchObject({ tier: 'quick', images: 'none', fixture: 'draw' })
    expect(spec.input.at(-1)!.content).toContain('Do not answer the question')
    expect(spec.input.at(-1)!.content).toContain('Order of P1, P2, P3?')
  })
})

describe('F-35 visual check questions', () => {
  it('asks a visual question every third time', () => {
    expect([0, 1, 2, 3, 4, 5].map(isVisualTurn)).toEqual([false, false, true, false, false, true])
  })

  it('picks a visual drill that fits the figure and the level', () => {
    expect(chooseVisualKind(1, 'chart', 0)).toBe('read-the-chart')
    expect(chooseVisualKind(1, 'diagram', 0)).toBe('label-it')
    expect(chooseVisualKind(5, 'table', 0)).toBe('spot-the-problem')
    expect(['predict-then-reveal', 'spot-the-problem']).toContain(chooseVisualKind(4, 'code', 1))
    expect(chooseVisualKind(1, 'photo', 0)).toBe('label-it')
    expect(chooseVisualKind(2, 'photo', 0)).toBe('label-it')
    for (const d of Object.values(VISUAL_DRILLS)) for (const l of d.levels) expect(chooseVisualKind(l, d.figures[0], 0)).not.toBeNull()
  })

  it('sends the page and the figure with a visual question', () => {
    const r: QuestionRequest = {
      skill: 'Round robin',
      level: 1,
      targetLevel: 2,
      kind: 'predict-then-reveal',
      adversarial: false,
      isReview: false,
      pages: [[4, 'text']],
      docName: 'L5.pdf',
      asked: [],
      misconceptions: [],
      figure: { page: 4, kind: 'diagram', caption: 'Ready queue', whatItShows: 'processes cycling' },
    }
    const spec = questionCall(course, r)
    expect(spec.images).toBe('page+crop')
    expect(spec.input.at(-1)!.content).toContain('visual question about the diagram on page 4 ("Ready queue")')
    expect(questionCall(course, { ...r, figure: null }).images).toBe('none')
  })
})

describe('F-36 photo answers', () => {
  const r = { skill: 'RR', kind: 'trace', question: 'Q', expected: 'E', rubric: '', answer: '', hintsUsed: 0 }

  it('grades a photo with the default tier and says how to read it', () => {
    const spec = gradeCall(course, { ...r, photo: true })
    expect(spec).toMatchObject({ tier: 'default', images: 'photo' })
    expect(spec.input.at(-1)!.content).toContain('(see the photo)')
    expect(spec.input.at(-1)!.content).toContain('photo of their hand-drawn work')
    expect(gradeCall(course, r)).toMatchObject({ tier: 'quick', images: 'none' })
  })

  it('shrinks photos to 1600 px on the long edge, never enlarging', () => {
    expect(fitSize(4000, 3000)).toEqual({ w: 1600, h: 1200 })
    expect(fitSize(1000, 3200)).toEqual({ w: 500, h: 1600 })
    expect(fitSize(800, 600)).toEqual({ w: 800, h: 600 })
  })
})
