// Shared behaviour for in-page dialogs:
// - Esc closes the dialog wherever focus is on the page (not only inside it).
// - Tab and Shift+Tab stay inside the dialog.
// - Focus goes into the dialog when it opens and back to the opener when it closes.
// Only the top dialog reacts when two are open (a confirm on top of settings, say).
import { useEffect, useRef, type RefObject } from 'react'

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), iframe, [tabindex]:not([tabindex="-1"])'

const stack: object[] = []

export function focusableIn(box: HTMLElement): HTMLElement[] {
  return [...box.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !el.closest('[hidden]') && el.getAttribute('aria-hidden') !== 'true')
}

export function useModal(box: RefObject<HTMLElement | null>, open: boolean, onClose: () => void) {
  const close = useRef(onClose)
  close.current = onClose
  // Record the opener while rendering: autoFocus inside the dialog moves focus
  // before effects run.
  const opener = useRef<HTMLElement | null>(null)
  const wasOpen = useRef(false)
  if (open && !wasOpen.current && document.activeElement instanceof HTMLElement) opener.current = document.activeElement
  wasOpen.current = open

  useEffect(() => {
    if (!open) return
    const me = {}
    stack.push(me)
    const back = opener.current
    const el = box.current
    if (el && !el.contains(document.activeElement)) {
      const auto = el.querySelector<HTMLElement>('[autofocus], [data-autofocus]')
      ;(auto ?? focusableIn(el)[0] ?? el).focus()
    }

    const onKey = (e: KeyboardEvent) => {
      if (stack[stack.length - 1] !== me || !box.current) return
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        close.current()
        return
      }
      if (e.key !== 'Tab') return
      const items = focusableIn(box.current)
      if (!items.length) {
        e.preventDefault()
        return
      }
      const first = items[0]
      const last = items[items.length - 1]
      const active = document.activeElement
      const inside = box.current.contains(active)
      if (e.shiftKey && (active === first || !inside)) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && (active === last || !inside)) {
        e.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      const i = stack.indexOf(me)
      if (i >= 0) stack.splice(i, 1)
      if (back?.isConnected) back.focus()
    }
  }, [open, box])
}
