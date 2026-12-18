// A small bar over text selected on the page (F-14, F-15): highlight it, add a note
// to it, or have the tutor explain it. It keeps a snapshot of the selection, so a
// click that clears the selection still acts on what was selected.
import { HIGHLIGHT_COLORS, type HighlightColor } from '../lib/model.ts'
import { HIGHLIGHT_BG } from '../lib/notes.ts'
import type { SelectionSnapshot } from './useSelectionSnapshot.ts'

interface Props {
  snap: SelectionSnapshot
  onHighlight: (color: HighlightColor) => void
  onNote: () => void
  onExplain: () => void
  canExplain: boolean
  /** Highlights and notes need a saved document. */
  canHighlight: boolean
}

export function SelectionBar({ snap, onHighlight, onNote, onExplain, canExplain, canHighlight }: Props) {
  if (!canHighlight && !canExplain) return null
  return (
    <div
      role="toolbar"
      aria-label="Selected text"
      className="absolute z-20 flex -translate-y-full items-center gap-1 rounded-lg border border-slate-200 bg-white p-1 text-sm shadow-lg dark:border-slate-700 dark:bg-slate-900"
      style={{ left: snap.at.x, top: Math.max(0, snap.at.y - 6) }}
      // Keep the text selected while the bar is clicked.
      onMouseDown={(e) => e.preventDefault()}
    >
      {canHighlight && HIGHLIGHT_COLORS.map((c) => (
        <button
          key={c}
          type="button"
          className="h-6 w-6 rounded-full border border-slate-300 dark:border-slate-600"
          style={{ background: HIGHLIGHT_BG[c] }}
          title={`Highlight ${c}`}
          aria-label={`Highlight ${c}`}
          onClick={() => onHighlight(c)}
        />
      ))}
      {canHighlight && (
        <>
          <span className="mx-0.5 h-5 w-px bg-slate-200 dark:bg-slate-700" />
          <button type="button" className="rounded px-2 py-1 hover:bg-slate-100 dark:hover:bg-slate-800" onClick={onNote}>
            Note
          </button>
        </>
      )}
      {canExplain && (
        <button type="button" className="rounded px-2 py-1 hover:bg-slate-100 dark:hover:bg-slate-800" onClick={onExplain}>
          Explain
        </button>
      )}
    </div>
  )
}
