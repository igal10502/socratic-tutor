import { render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import App from './App'

afterEach(() => vi.unstubAllGlobals())

test('shows backend health from /api/health', async () => {
  const fetchMock = vi.fn().mockResolvedValue(
    new Response(
      JSON.stringify({
        status: 'ok',
        version: '0.1.0',
        db: { ok: true, sqlite_version: '3.45.0', fts5: true },
        tutor_prompt_loaded: true,
        model: 'claude-opus-5-5',
        api_key_configured: false,
      }),
    ),
  )
  vi.stubGlobal('fetch', fetchMock)

  render(<App />)

  expect(await screen.findByTestId('health')).toBeInTheDocument()
  expect(screen.getByText('ok (v0.1.0)')).toBeInTheDocument()
  expect(screen.getByText('not set (.env)')).toBeInTheDocument()
  expect(fetchMock).toHaveBeenCalledWith('/api/health', expect.anything())
})

test('shows an error when the backend is down', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
  render(<App />)
  expect(await screen.findByRole('alert')).toHaveTextContent('Backend unreachable')
})
