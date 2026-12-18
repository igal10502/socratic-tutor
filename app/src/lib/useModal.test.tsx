import { useRef, useState, type ReactNode } from 'react'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useModal } from './useModal.ts'

function Dialog({ name, onClose, children }: { name: string; onClose: () => void; children?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useModal(ref, true, onClose)
  return (
    <div ref={ref} role="dialog" aria-label={name}>
      <button type="button">{name} first</button>
      <button type="button">{name} last</button>
      {children}
    </div>
  )
}

function Harness() {
  const [open, setOpen] = useState(false)
  const [inner, setInner] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      <button type="button">Outside</button>
      {open && (
        <Dialog name="outer" onClose={() => setOpen(false)}>
          <button type="button" onClick={() => setInner(true)}>
            Ask
          </button>
          {inner && <Dialog name="inner" onClose={() => setInner(false)} />}
        </Dialog>
      )}
    </>
  )
}

const key = (k: string, shift = false) => act(() => void fireEvent.keyDown(document.activeElement ?? document.body, { key: k, shiftKey: shift }))

describe('useModal', () => {
  it('moves focus in, keeps Tab inside, closes on Esc and returns focus to the opener', () => {
    render(<Harness />)
    const opener = screen.getByText('Open')
    opener.focus()
    fireEvent.click(opener)
    expect(document.activeElement).toBe(screen.getByText('outer first'))

    key('Tab', true) // Shift+Tab from the first item wraps to the last
    expect(document.activeElement).toBe(screen.getByText('Ask'))
    key('Tab') // Tab from the last wraps to the first
    expect(document.activeElement).toBe(screen.getByText('outer first'))

    screen.getByText('Outside').focus() // focus escaped somehow: Tab brings it back
    key('Tab')
    expect(document.activeElement).toBe(screen.getByText('outer first'))

    document.body.focus() // Esc works even when focus is not in the dialog
    key('Escape')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })

  it('only the top dialog reacts to Esc', () => {
    render(<Harness />)
    fireEvent.click(screen.getByText('Open'))
    const ask = screen.getByText('Ask')
    ask.focus()
    fireEvent.click(ask)
    expect(screen.getAllByRole('dialog')).toHaveLength(2)
    key('Escape')
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(document.activeElement).toBe(ask)
    key('Escape')
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
