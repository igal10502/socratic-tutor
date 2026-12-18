// In-page confirm dialog: confirm() doesn't work in an artifact (SPEC.md 4.4).
import { useEffect, useRef } from 'react'
import { button } from './Layout.tsx'

export interface Ask {
  title: string
  body: string
  confirmLabel: string
  danger?: boolean
  resolve: (ok: boolean) => void
}

export function ConfirmDialog({ ask, onClose }: { ask: Ask; onClose: (ok: boolean) => void }) {
  const cancelRef = useRef<HTMLButtonElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    cancelRef.current?.focus()
    return () => previous?.focus?.()
  }, [])
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose(false)
      }}
    >
      <div
        ref={boxRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby="confirm-body"
        className="w-full max-w-md rounded-xl bg-white p-5 shadow-xl dark:bg-slate-900"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation()
            onClose(false)
          }
          if (e.key === 'Tab') {
            // Keep focus inside the dialog.
            const items = boxRef.current?.querySelectorAll<HTMLElement>('button') ?? []
            const first = items[0]
            const last = items[items.length - 1]
            if (e.shiftKey && document.activeElement === first) {
              e.preventDefault()
              last?.focus()
            } else if (!e.shiftKey && document.activeElement === last) {
              e.preventDefault()
              first?.focus()
            }
          }
        }}
      >
        <h2 id="confirm-title" className="mb-2 font-semibold" dir="auto">
          {ask.title}
        </h2>
        <p id="confirm-body" className="mb-5 text-sm text-slate-600 dark:text-slate-300" dir="auto">
          {ask.body}
        </p>
        <div className="flex justify-end gap-2">
          <button ref={cancelRef} type="button" className={button} onClick={() => onClose(false)}>
            Cancel
          </button>
          <button
            type="button"
            className={`${button} ${ask.danger ? 'border-red-300 text-red-700 dark:text-red-400' : ''}`}
            onClick={() => onClose(true)}
          >
            {ask.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
