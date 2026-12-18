// "Drag a box to explain" (F-32): while on, the page takes a drag instead of a text
// selection; the box becomes an "Explain this area" request (call c with the page
// and the crop). Works with a mouse, a pen or a finger.
import { useEffect, useRef, useState } from 'react'
import { button, primaryButton } from '../components/Layout.tsx'
import { boxFromDrag, type Box } from '../lib/box.ts'

interface Props {
  onExplain: (box: Box) => void
  onCancel: () => void
}

export function RegionSelect({ onExplain, onCancel }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const start = useRef<{ x: number; y: number } | null>(null)
  const [draft, setDraft] = useState<Box | null>(null)
  const [box, setBox] = useState<Box | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])

  const point = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  const size = () => {
    const r = ref.current!.getBoundingClientRect()
    return [r.width, r.height] as const
  }
  const shown = draft ?? box

  return (
    <div
      ref={ref}
      className="absolute inset-0 z-10 cursor-crosshair touch-none bg-slate-900/10"
      aria-label="Drag a box over the part of the page to explain"
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.currentTarget.setPointerCapture(e.pointerId)
        start.current = point(e)
        setBox(null)
        setDraft(null)
      }}
      onPointerMove={(e) => {
        if (!start.current) return
        setDraft(boxFromDrag(start.current, point(e), ...size()))
      }}
      onPointerUp={(e) => {
        if (!start.current) return
        const b = boxFromDrag(start.current, point(e), ...size())
        start.current = null
        setDraft(null)
        setBox(b)
      }}
    >
      {!shown && (
        <p className="pointer-events-none absolute start-1/2 top-3 -translate-x-1/2 rounded-md bg-slate-900/80 px-3 py-1.5 text-sm whitespace-nowrap text-white rtl:translate-x-1/2">
          Drag a box over what you want explained · Esc to cancel
        </p>
      )}
      {shown && (
        <div
          className="pointer-events-none absolute rounded border-2 border-indigo-500 bg-indigo-500/10"
          style={{ left: `${shown[0] * 100}%`, top: `${shown[1] * 100}%`, width: `${shown[2] * 100}%`, height: `${shown[3] * 100}%` }}
        />
      )}
      {box && (
        <div
          className="absolute flex gap-2"
          style={{ left: `${box[0] * 100}%`, top: `calc(${(box[1] + box[3]) * 100}% + 6px)` }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <button type="button" className={primaryButton} onClick={() => onExplain(box)}>
            Explain this area
          </button>
          <button type="button" className={button} onClick={onCancel}>
            Cancel
          </button>
        </div>
      )}
    </div>
  )
}
