import { describe, expect, it } from 'vitest'
import { parseHash, routeHash } from './router.ts'

const ID = '0b6f3c1e-8a2d-4f7b-9c1e-2d3f4a5b6c7d'

describe('hash router', () => {
  it('parses every route', () => {
    expect(parseHash('')).toEqual({ name: 'library' })
    expect(parseHash('#')).toEqual({ name: 'library' })
    expect(parseHash('#library')).toEqual({ name: 'library' })
    expect(parseHash('#review')).toEqual({ name: 'review' })
    expect(parseHash(`#course-${ID}`)).toEqual({ name: 'course', id: ID })
    expect(parseHash(`#doc-${ID}-p12`)).toEqual({ name: 'doc', id: ID, page: 12 })
    expect(parseHash('#read-p3')).toEqual({ name: 'read', page: 3 })
  })

  it('round-trips through routeHash', () => {
    for (const r of [
      { name: 'library' } as const,
      { name: 'review' } as const,
      { name: 'course', id: ID } as const,
      { name: 'doc', id: ID, page: 7 } as const,
      { name: 'read', page: 2 } as const,
    ]) {
      expect(parseHash(routeHash(r))).toEqual(r)
    }
  })

  it('only produces #name hashes', () => {
    expect(routeHash({ name: 'doc', id: ID, page: 3 })).toMatch(/^#[A-Za-z0-9-]+$/)
    expect(routeHash({ name: 'doc', id: ID, page: 0 })).toBe(`#doc-${ID}-p1`)
  })

  it('treats anything else as not found, including old-style paths', () => {
    expect(parseHash('#/courses/1')).toMatchObject({ name: 'notfound' })
    expect(parseHash('#doc-123-p1')).toMatchObject({ name: 'notfound' })
    expect(parseHash('#course-NOTANID')).toMatchObject({ name: 'notfound' })
    expect(parseHash('#settings')).toMatchObject({ name: 'notfound' })
    expect(parseHash(`#doc-${ID}-p0`)).toEqual({ name: 'doc', id: ID, page: 1 })
  })

  it('refuses to build a route from a malformed id', () => {
    expect(() => routeHash({ name: 'course', id: 'a/b' })).toThrow()
  })
})

describe('course tools routes (F-20, F-21)', () => {
  const id = '15401785-3992-418e-b1ce-a172585523ee'
  it('parses and builds #assess-<id> and #aids-<id>', () => {
    expect(parseHash(`#assess-${id}`)).toEqual({ name: 'assess', id })
    expect(parseHash(`#aids-${id}`)).toEqual({ name: 'aids', id })
    expect(routeHash({ name: 'assess', id })).toBe(`#assess-${id}`)
    expect(routeHash({ name: 'aids', id })).toBe(`#aids-${id}`)
    expect(parseHash('#assess-nope').name).toBe('notfound')
  })
})
