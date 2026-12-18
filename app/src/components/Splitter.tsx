// A draggable divider that resizes the pane to its right (the tutor), like Claude's
// side panel. Drag with the mouse or touch; with the keyboard, ←/→ resize, Home/End
// go to the limits; double-click resets.
import { useRef } from 'react'

interface Props {
  /** Width of the pane on the right, in px. */
  width: number
  min: number
  /** Called with a function so the limit can depend on the window at drag time. */
  max: () => number
  onWidth: (w: number) => void
  onReset: () => void
  label: string
}

export function Splitter({ width, min, max, onWidth, onReset, label }: Props) {
  const drag = useRef<{ x: number; w: number } | null>(null)
  const clamp = (w: number) => Math.round(Math.min(Math.max(w, min), Math.max(min, max())))
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={Math.round(width)}
      aria-valuemin={min}
      aria-valuemax={Math.round(max())}
      tabIndex={0}
      title="Drag to resize · double-click to reset"
      className="group relative w-1.5 shrink-0 cursor-col-resize touch-none bg-slate-200 outline-none hover:bg-indigo-400 focus-visible:bg-indigo-500 dark:bg-slate-800 dark:hover:bg-indigo-500"
      onPointerDown={(e) => {
        e.preventDefault()
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = { x: e.clientX, w: width }
        document.body.style.cursor = 'col-resize'
        document.body.style.userSelect = 'none'
      }}
      onPointerMove={(e) => {
        if (!drag.current) return
        // The pane is on the right: dragging left makes it wider.
        onWidth(clamp(drag.current.w + (drag.current.x - e.clientX)))
      }}
      onPointerUp={(e) => {
        drag.current = null
        e.currentTarget.releasePointerCapture(e.pointerId)
        document.body.style.cursor = ''
        document.body.style.userSelect = ''
      }}
      onDoubleClick={onReset}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 96 : 32
        const next =
          e.key === 'ArrowLeft' ? width + step : e.key === 'ArrowRight' ? width - step : e.key === 'Home' ? max() : e.key === 'End' ? min : null
        if (next === null) return
        e.preventDefault()
        onWidth(clamp(next))
      }}
    >
      {/* A wider invisible hit area. */}
      <span className="absolute inset-y-0 -left-1.5 -right-1.5" />
    </div>
  )
}
