import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import App from './App.tsx'
import { localDate } from './lib/format.ts'
import { newId, repo, timeId, type Skill } from './lib/model.ts'
import { createDevPlatform } from './platform/devPlatform.ts'
import { memoryKV } from './platform/kv.ts'
import type { CapabilityName } from './platform/types.ts'

const make = (unavailable: CapabilityName[] = []) =>
  createDevPlatform({ storeKV: memoryKV(), fileKV: memoryKV(), latencyMs: 0, chunkMs: 0, unavailable })

beforeEach(() => {
  location.hash = ''
})
afterEach(() => {
  location.hash = ''
})

describe('App', () => {
  it('shows an empty library with the usage note and the dev panel', async () => {
    render(<App platform={await make()} />)
    expect(await screen.findByText(/No courses yet/)).toBeInTheDocument()
    // A-01 (the long words are hidden on small screens, by CSS only).
    expect(screen.getByTitle('Every tutor answer uses your own Claude usage')).toHaveTextContent('Tutor uses your Claude plan · 0 calls this session')
    expect(screen.getByRole('button', { name: 'Dev mock' })).toBeInTheDocument()
  })

  it('creates a course and opens it by hash', async () => {
    const platform = await make()
    render(<App platform={platform} />)
    fireEvent.change(await screen.findByPlaceholderText('e.g. Operating Systems'), { target: { value: 'Networks' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create course' }))
    await waitFor(() => expect(location.hash).toMatch(/^#course-[0-9a-f-]{36}$/))
    expect(await screen.findByRole('heading', { name: 'Networks' })).toBeInTheDocument()
    expect(await screen.findByText(/^No documents yet\./)).toBeInTheDocument()
    expect((await repo(platform.store).listCourses())[0].name).toBe('Networks')
  })

  it('lists courses with their PDF and page counts', async () => {
    const platform = await make()
    const r = repo(platform.store)
    const id = newId()
    await r.saveCourse({ id, name: 'OS', mode: 'exam', deadline: null, teachingLanguage: 'auto', createdAt: 1, lastOpenedAt: null })
    await r.saveDoc({
      id: newId(),
      courseId: id,
      filename: 'l1.pdf',
      assetId: 'x',
      sizeBytes: 1,
      pageCount: 12,
      kind: 'slides',
      outline: [],
      visualPages: [],
      lastPage: 4,
      createdAt: 1,
      lastOpenedAt: null,
    })
    render(<App platform={platform} />)
    expect(await screen.findByText('1 document · 12 pages')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('link', { name: /OS/ }))
    const open = await screen.findByRole('link', { name: 'Open' })
    expect(open.getAttribute('href')).toMatch(/^#doc-[0-9a-f-]{36}-p4$/) // F-13: reopens at the last page
  })

  it('A-02: without a store, the library explains why and still offers the reader', async () => {
    render(<App platform={await make(['db', 'assets'])} />)
    expect(await screen.findByText(/Saving isn't available in this view/)).toBeInTheDocument()
    expect(screen.getByText(/Uploading PDFs needs edit access/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open a file without saving' })).toBeInTheDocument()
    expect(screen.queryByRole('form', { name: 'New course' })).toBeNull()
  })

  it('A-02: opening an unsupported file without saving says why and stays on the library', async () => {
    const { container } = render(<App platform={await make(['db', 'assets'])} />)
    await screen.findByRole('button', { name: 'Open a file without saving' })
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    const file = new File(['a,b\n1,2\n'], 'grades.csv', { type: 'text/csv' })
    fireEvent.change(input, { target: { files: [file] } })
    expect(await screen.findByText(/grades\.csv: \.csv files aren’t supported yet/)).toBeInTheDocument()
    expect(location.hash).not.toMatch(/^#read/)
  })

  it('asks in a page dialog before deleting a course', async () => {
    const platform = await make()
    const r = repo(platform.store)
    const id = newId()
    await r.saveCourse({ id, name: 'Gone', mode: 'course', deadline: null, teachingLanguage: 'auto', createdAt: 1, lastOpenedAt: null })
    location.hash = `#course-${id}`
    render(<App platform={platform} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Delete course' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent('Delete the course “Gone”?')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(await r.getCourse(id)).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Delete course' }))
    const again = await screen.findByRole('alertdialog')
    await act(async () => {
      fireEvent.click(within(again).getByRole('button', { name: 'Delete course' }))
    })
    await waitFor(() => expect(location.hash).toBe('#library'))
    expect(await r.getCourse(id)).toBeNull()
  })

  it('shows due reviews across courses on #review, with overall % and due counts in the library', async () => {
    const platform = await make()
    const r = repo(platform.store)
    const today = localDate()
    const skill = (courseId: string, slug: string, name: string, level: number, due: string | null): Skill => ({
      courseId,
      slug,
      name,
      parent: null,
      pages: [],
      level,
      streak: 0,
      adversarialInStreak: false,
      failsByKind: {},
      review: due ? { intervalIndex: 0, due } : null,
      peakLevel: level,
      updatedAt: 1,
    })
    const os = newId()
    const net = newId()
    await r.saveCourse({ id: os, name: 'OS', mode: 'exam', deadline: null, teachingLanguage: 'auto', createdAt: 1, lastOpenedAt: null })
    await r.saveCourse({ id: net, name: 'Networks', mode: 'course', deadline: null, teachingLanguage: 'auto', createdAt: 2, lastOpenedAt: null })
    await r.saveSkill(skill(os, 'rr', 'Round robin', 3, today), 0)
    await r.saveSkill(skill(os, 'dl', 'Deadlock', 1, null), 1)
    await r.saveSkill(skill(net, 'tcp', 'TCP handshake', 4, today), 0)
    await r.saveMistake({ id: timeId(5), courseId: os, skillSlug: 'dl', question: 'Q', answer: 'A', misconception: 'thinks deadlock needs two locks only', pages: [], open: true, at: 5 })
    render(<App platform={platform} />)
    expect(await screen.findByRole('link', { name: 'Review (2)' })).toBeInTheDocument()
    expect(screen.getByText('40%')).toBeInTheDocument() // OS: levels 3 and 1
    expect(screen.getAllByText('1 due today')).toHaveLength(2)

    location.hash = '#review'
    const due = await screen.findByRole('region', { name: 'Due today' })
    expect(within(due).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      // Both due today: the lower level first, then the other course.
      expect.stringContaining('Round robin'),
      expect.stringContaining('TCP handshake'),
    ])
    expect(within(due).getAllByRole('button', { name: 'Review now' })[0]).toBeDisabled() // no documents to open
    expect(screen.getByRole('region', { name: 'Open misconceptions' })).toHaveTextContent('thinks deadlock needs two locks only')
  })

  it('shows a not-found page for unknown hashes', async () => {
    location.hash = '#/courses/1'
    render(<App platform={await make()} />)
    expect(await screen.findByText(/nothing at this address/)).toBeInTheDocument()
  })
})
