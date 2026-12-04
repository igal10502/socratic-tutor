import { render } from '@testing-library/react'
import { expect, test } from 'vitest'
import { Snippet } from '../components/Snippet'
import { daysUntil, examCountdown, formatBytes } from './format'
import { activeOutlineIndex, stepZoom, ZOOM_STEPS } from './reader'

test('daysUntil and examCountdown', () => {
  const today = new Date(2026, 11, 4)
  expect(daysUntil('2026-12-10', today)).toBe(6)
  expect(examCountdown('2026-12-10', today)).toBe('Exam in 6 days')
  expect(examCountdown('2026-12-05', today)).toBe('Exam tomorrow')
  expect(examCountdown('2026-12-04', today)).toBe('Exam today')
  expect(examCountdown('2026-11-30', today)).toBe('Exam passed')
  expect(examCountdown(null)).toBeNull()
})

test('formatBytes', () => {
  expect(formatBytes(512)).toBe('512 B')
  expect(formatBytes(2048)).toBe('2 KB')
  expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB')
})

test('activeOutlineIndex picks the section containing the page', () => {
  const outline = [
    { level: 1, title: 'A', page: 2, source: 'toc' as const },
    { level: 2, title: 'B', page: 5, source: 'toc' as const },
  ]
  expect(activeOutlineIndex(outline, 1)).toBe(-1)
  expect(activeOutlineIndex(outline, 4)).toBe(0)
  expect(activeOutlineIndex(outline, 9)).toBe(1)
})

test('stepZoom stays within the steps', () => {
  expect(stepZoom(1, 1)).toBe(1.25)
  expect(stepZoom(ZOOM_STEPS[0], -1)).toBe(ZOOM_STEPS[0])
  expect(stepZoom(ZOOM_STEPS.at(-1)!, 1)).toBe(ZOOM_STEPS.at(-1))
})

test('Snippet marks highlighted words', () => {
  const { container } = render(<Snippet text={'a \u0002quantum\u0003 b \u0002q\u0003'} />)
  expect([...container.querySelectorAll('mark')].map((m) => m.textContent)).toEqual(['quantum', 'q'])
  expect(container.textContent).toBe('a quantum b q')
})
