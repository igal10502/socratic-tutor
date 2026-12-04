// Exports inside an artifact are Copy buttons (SPEC.md 4.4: downloads are blocked).
// Tries the clipboard API, then the older copy command on the selected text, and
// otherwise leaves the text selected with a "press Ctrl+C" hint.
import { useRef, useState } from 'react'
import { button, primaryButton } from './Layout.tsx'

interface Props {
  text: string
  label: string
  /** Rows of the read-only text box; 0 hides it until the copy needs a fallback. */
  rows?: number
  onClose?: () => void
}

export function CopyBox({ text, label, rows = 0, onClose }: Props) {
  const area = useRef<HTMLTextAreaElement>(null)
  const [state, setState] = useState<'idle' | 'copied' | 'select'>('idle')
  const showArea = rows > 0 || state === 'select'

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setState('copied')
      return
    } catch {
      // Blocked in this frame: fall through.
    }
    setState('select')
    // The box is shown now; select its text on the next frame.
    requestAnimationFrame(() => {
      const el = area.current
      if (!el) return
      el.focus()
      el.select()
      let ok = false
      try {
        ok = document.execCommand('copy')
      } catch {
        ok = false
      }
      if (ok) setState('copied')
    })
  }

  return (
    <div className="flex flex-col gap-2">
      {showArea && (
        <textarea
          ref={area}
          readOnly
          dir="auto"
          aria-label={`${label} text`}
          rows={Math.max(rows, 8)}
          className="w-full resize-y rounded-md border border-slate-300 bg-slate-50 p-2 font-mono text-[12px] leading-snug whitespace-pre dark:border-slate-700 dark:bg-slate-950"
          value={text}
          onFocus={(e) => e.currentTarget.select()}
        />
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={primaryButton} onClick={() => void copy()}>
          {label}
        </button>
        {onClose && (
          <button type="button" className={button} onClick={onClose}>
            Close
          </button>
        )}
        {state === 'copied' && <span className="text-xs text-emerald-700 dark:text-emerald-400">Copied</span>}
        {state === 'select' && <span className="text-xs text-slate-500">Selected: press Ctrl+C (or ⌘C) to copy</span>}
      </div>
    </div>
  )
}
