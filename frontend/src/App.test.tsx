import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { AppRoutes } from './App'
import { mockApi, sampleCourse, sampleDoc, samplePages } from './test/mockApi'

// pdf.js needs a real canvas/worker; the reader's PDF view is covered in the browser.
vi.mock('./components/PdfCanvas', () => ({
  default: ({ page }: { page: number }) => <div data-testid="pdf-canvas">pdf page {page}</div>,
}))

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

function LocationProbe() {
  const loc = useLocation()
  return <div data-testid="location">{loc.pathname + loc.search}</div>
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppRoutes />
      <Routes>
        <Route path="*" element={<LocationProbe />} />
      </Routes>
    </MemoryRouter>,
  )
}

const health = {
  status: 'ok',
  version: '0.1.0',
  db: { ok: true, sqlite_version: '3.49.1', fts5: true },
  tutor_prompt_loaded: true,
  model: 'claude-opus-5-5',
  api_key_configured: false,
}

describe('Library', () => {
  test('lists courses and shows backend health', async () => {
    mockApi({ 'GET /courses': [sampleCourse], 'GET /health': health })
    renderAt('/')
    const grid = await screen.findByTestId('course-grid')
    expect(within(grid).getByText('Operating Systems')).toBeInTheDocument()
    expect(within(grid).getByText('1 PDF · 4 pages')).toBeInTheDocument()
    expect(await screen.findByTestId('health')).toHaveTextContent('no Claude API key')
  })

  test('creating a course opens it', async () => {
    const { calls } = mockApi({
      'GET /courses': [],
      'GET /health': health,
      'POST /courses': { ...sampleCourse, id: 5, name: 'Networks', document_count: 0, page_count: 0 },
      'GET /courses/5': { ...sampleCourse, id: 5, name: 'Networks', document_count: 0, page_count: 0 },
      'GET /courses/5/documents': [],
    })
    renderAt('/')
    fireEvent.change(await screen.findByLabelText('Course name'), { target: { value: 'Networks' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create course' }))
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/courses/5'))
    const post = calls.find((c) => c.method === 'POST')!
    expect(JSON.parse(String(post.init!.body))).toMatchObject({ name: 'Networks', mode: 'course' })
  })

  test('shows an error when the backend is down', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    renderAt('/')
    expect(await screen.findByText(/Backend unreachable/)).toBeInTheDocument()
  })
})

describe('Course page', () => {
  test('dropping PDFs uploads them and reports rejected files', async () => {
    let uploaded: FormData | null = null
    mockApi({
      'GET /courses/1': sampleCourse,
      'GET /courses/1/documents': [sampleDoc],
      'POST /courses/1/documents': (init: RequestInit | undefined) => {
        uploaded = init!.body as FormData
        return { documents: [sampleDoc], rejected: [{ filename: 'b.pdf', reason: 'Not a PDF file.' }] }
      },
    })
    renderAt('/courses/1')
    expect(await screen.findByText('lecture5.pdf')).toBeInTheDocument()

    const a = new File(['%PDF-1.7'], 'a.pdf', { type: 'application/pdf' })
    const b = new File(['nope'], 'b.pdf', { type: 'application/pdf' })
    const txt = new File(['hello'], 'notes.txt', { type: 'text/plain' })
    fireEvent.drop(screen.getByTestId('dropzone'), { dataTransfer: { files: [a, b, txt] } })

    expect(await screen.findByText('b.pdf: Not a PDF file.')).toBeInTheDocument()
    const names = (uploaded!.getAll('files') as File[]).map((f) => f.name)
    expect(names).toEqual(['a.pdf', 'b.pdf']) // non-PDFs filtered client-side
  })

  test('shows rendering progress for documents still processing', async () => {
    mockApi({
      'GET /courses/1': sampleCourse,
      'GET /courses/1/documents': [{ ...sampleDoc, status: 'processing', pages_rendered: 1 }],
    })
    renderAt('/courses/1')
    expect(await screen.findByText('Rendering 25%')).toBeInTheDocument()
  })
})

describe('Reader', () => {
  const routes = () => ({
    'GET /documents/7': sampleDoc,
    'GET /documents/7/pages': samplePages,
    'GET /courses/1': sampleCourse,
    'PATCH /documents/7': (init: RequestInit | undefined) => ({
      ...sampleDoc,
      last_page: JSON.parse(String(init!.body)).last_page,
    }),
    'GET /documents/7/search': (_: unknown, url: URL) =>
      url.searchParams.get('q')?.startsWith('quant')
        ? [{ document_id: 7, page: 2, snippet: 'time \u0002quantum\u0003 q' }]
        : [],
  })

  test('reopens at the remembered last page', async () => {
    mockApi(routes())
    renderAt('/documents/7')
    expect(await screen.findByTestId('pdf-canvas')).toHaveTextContent('pdf page 3')
    expect(screen.getByTestId('location')).toHaveTextContent('/documents/7?page=3')
    // The current outline section is marked.
    expect(screen.getByRole('button', { name: /Gantt chart/ })).toHaveAttribute('aria-current', 'true')
  })

  test('a ?page= link wins over the last page (citations)', async () => {
    mockApi(routes())
    renderAt('/documents/7?page=2')
    expect(await screen.findByTestId('pdf-canvas')).toHaveTextContent('pdf page 2')
  })

  test('navigation, outline and keyboard move pages and save the last page', async () => {
    const { calls } = mockApi(routes())
    renderAt('/documents/7')
    await screen.findByText('pdf page 3')

    fireEvent.click(screen.getByRole('button', { name: 'Next page' }))
    expect(screen.getByTestId('pdf-canvas')).toHaveTextContent('pdf page 4')
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: /CPU Scheduling/ }))
    expect(screen.getByTestId('pdf-canvas')).toHaveTextContent('pdf page 1')

    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(screen.getByTestId('pdf-canvas')).toHaveTextContent('pdf page 2')
    fireEvent.keyDown(window, { key: 'End' })
    expect(screen.getByTestId('pdf-canvas')).toHaveTextContent('pdf page 4')

    await waitFor(() => {
      const patches = calls.filter((c) => c.method === 'PATCH')
      expect(JSON.parse(String(patches.at(-1)!.init!.body))).toEqual({ last_page: 4 })
    })
  })

  test('search lists matching pages and jumps to them', async () => {
    mockApi(routes())
    renderAt('/documents/7')
    await screen.findByText('pdf page 3')
    fireEvent.keyDown(window, { key: 'f', ctrlKey: true })
    fireEvent.change(screen.getByLabelText('Search this PDF'), { target: { value: 'quant' } })
    const hit = await screen.findByRole('button', { name: /p\. 2/ })
    expect(within(hit).getByText('quantum').tagName).toBe('MARK')
    fireEvent.click(hit)
    expect(screen.getByTestId('pdf-canvas')).toHaveTextContent('pdf page 2')
  })

  test('image view shows the stored page render (F-28) and thumbnails', async () => {
    mockApi(routes())
    renderAt('/documents/7')
    await screen.findByText('pdf page 3')
    fireEvent.click(screen.getByRole('button', { name: 'Image' }))
    expect(screen.getByTestId('page-image')).toHaveAttribute('src', '/api/documents/7/pages/3/image')

    fireEvent.click(screen.getByRole('tab', { name: 'pages' }))
    fireEvent.click(screen.getByRole('button', { name: 'Page 1' }))
    expect(screen.getByTestId('page-image')).toHaveAttribute('src', '/api/documents/7/pages/1/image')
  })
})
