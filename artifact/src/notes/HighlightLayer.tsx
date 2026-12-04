// Highlights drawn over the page (F-15). They never block text selection; a note
// marker on a highlight opens that note.
import type { Note } from '../lib/model.ts'
import { HIGHLIGHT_BG } from '../lib/notes.ts'

export function HighlightLayer({ notes, onOpen }: { notes: Note[]; onOpen: (n: Note) => void }) {
  return (
    <div className="pointer-events-none absolute inset-0" aria-hidden>
      {notes.map((n) =>
        n.rects.map((r, i) => (
          <div
            key={`${n.id}-${i}`}
            className="absolute rounded-[2px] mix-blend-multiply"
            style={{ left: `${r[0] * 100}%`, top: `${r[1] * 100}%`, width: `${r[2] * 100}%`, height: `${r[3] * 100}%`, background: HIGHLIGHT_BG[n.color] }}
          />
        )),
      )}
      {notes
        .filter((n) => n.rects.length > 0 && n.note.trim())
        .map((n) => {
          const r = n.rects[0]
          return (
            <button
              key={`${n.id}-m`}
              type="button"
              className="pointer-events-auto absolute flex h-4 w-4 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-amber-500 text-[9px] font-bold text-white shadow"
              style={{ left: `${r[0] * 100}%`, top: `${r[1] * 100}%` }}
              title={n.note}
              aria-label={`Open note: ${n.note.slice(0, 60)}`}
              onClick={() => onOpen(n)}
            >
              ✎
            </button>
          )
        })}
    </div>
  )
}
