import { describe, expect, it } from 'vitest'
import { errorInfo, formatReport, redactId } from './report.ts'

describe('check report helpers', () => {
  it('never prints a full user id', () => {
    expect(redactId('u_1234567890')).toBe('u_… (12 chars)')
    expect(redactId(null)).toBe('(none)')
  })

  it('reads runtime rejections, which are plain objects', () => {
    expect(errorInfo({ code: 'not_granted', message: 'no' })).toEqual({ code: 'not_granted', message: 'no' })
    expect(errorInfo(new TypeError('bad path'))).toEqual({ message: 'bad path', name: 'TypeError' })
    expect(errorInfo('x')).toEqual({ message: 'x' })
  })

  it('formats a report with a local date', () => {
    const r = JSON.parse(formatReport({ a: 1 }, { use: { status: 'pass', ms: 3 } }, new Date(2026, 11, 4, 9, 5)))
    expect(r.at).toBe('2026-12-04 09:05')
    expect(r.results.use.status).toBe('pass')
  })
})
