import { describe, expect, it } from 'vitest'
import { boxFromDrag, mergeLineBoxes, rectToBox } from './box.ts'

describe('boxes on a page', () => {
  it('turns a drag in any direction into a fractional box, clipped to the page', () => {
    expect(boxFromDrag({ x: 10, y: 20 }, { x: 60, y: 120 }, 100, 200)).toEqual([0.1, 0.1, 0.5, 0.5])
    expect(boxFromDrag({ x: 60, y: 120 }, { x: 10, y: 20 }, 100, 200)).toEqual([0.1, 0.1, 0.5, 0.5])
    expect(boxFromDrag({ x: -50, y: 0 }, { x: 150, y: 400 }, 100, 200)).toEqual([0, 0, 1, 1])
  })

  it('ignores a click or a sliver', () => {
    expect(boxFromDrag({ x: 10, y: 10 }, { x: 11, y: 90 }, 100, 100)).toBeNull()
    expect(boxFromDrag({ x: 10, y: 10 }, { x: 10, y: 10 }, 100, 100)).toBeNull()
  })

  it('maps client rectangles into page fractions', () => {
    const page = { left: 100, top: 50, width: 400, height: 200 }
    const b = rectToBox({ left: 200, top: 100, width: 100, height: 20 }, page)!
    ;[0.25, 0.25, 0.25, 0.1].forEach((v, i) => expect(b[i]).toBeCloseTo(v))
    expect(rectToBox({ left: 0, top: 0, width: 10, height: 10 }, page)).toBeNull()
  })

  it('merges touching boxes on one line and keeps lines apart', () => {
    const merged = mergeLineBoxes([
      [0.1, 0.1, 0.2, 0.02],
      [0.3, 0.1, 0.2, 0.02],
      [0.1, 0.13, 0.4, 0.02],
      [0.5, 0.5, 0.0001, 0.02],
    ])
    expect(merged).toHaveLength(2)
    expect(merged[0][0]).toBeCloseTo(0.1)
    expect(merged[0][2]).toBeCloseTo(0.4)
    expect(merged[1]).toEqual([0.1, 0.13, 0.4, 0.02])
  })
})
