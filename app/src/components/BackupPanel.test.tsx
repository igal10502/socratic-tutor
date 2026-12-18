import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { BackupPanel } from './AiSettings.tsx'
import type { BackupResult, DesktopBridge } from '../platform/desktop.ts'

const bridgeWith = (exp: () => Promise<BackupResult>, imp: () => Promise<BackupResult>) =>
  ({ backup: { export: vi.fn(exp), import: vi.fn(imp) } }) as unknown as DesktopBridge

describe('BackupPanel', () => {
  it('shows what was saved', async () => {
    const bridge = bridgeWith(async () => ({ courses: 3, files: 1, bytes: 12.4 * 1024 * 1024, path: 'C:\\Users\\me\\Documents\\b.studydesk' }), async () => ({ canceled: true }))
    render(<BackupPanel bridge={bridge} />)
    fireEvent.click(screen.getByText('Save a backup…'))
    await waitFor(() => expect(screen.getByText(/Saved 3 courses and 1 file \(12\.4 MB\)/)).toBeTruthy())
    expect(screen.getByText('C:\\Users\\me\\Documents\\b.studydesk')).toBeTruthy()
  })

  it('offers a reload after a restore and says what was replaced', async () => {
    const bridge = bridgeWith(async () => ({ canceled: true }), async () => ({ courses: 2, files: 4, replaced: 1, safety: 'x' }))
    render(<BackupPanel bridge={bridge} />)
    fireEvent.click(screen.getByText('Restore from a backup…'))
    await waitFor(() => expect(screen.getByText(/Restored 2 courses and 4 files\. 1 item on this PC was replaced/)).toBeTruthy())
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy()
  })

  it('shows errors and shows nothing when the dialog is canceled', async () => {
    let n = 0
    const bridge = bridgeWith(async () => ({ canceled: true }), async () => (n++ ? { canceled: true } : { error: 'This is not a StudyDesk backup file.' }))
    render(<BackupPanel bridge={bridge} />)
    fireEvent.click(screen.getByText('Restore from a backup…'))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('not a StudyDesk backup'))
    fireEvent.click(screen.getByText('Restore from a backup…'))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })
})
