// Outlines of the figures the vision pass found, drawn over the page (F-30). Clicking
// one asks the tutor to explain that figure (call c).
import type { Figure } from './calls.ts'

export function FigureOverlay({ figures, onExplain }: { figures: Figure[]; onExplain: (f: Figure) => void }) {
  return (
    <div className="pointer-events-none absolute inset-0" aria-label="Figures on this page">
      {figures
        .filter((f) => f.bbox)
        .map((f) => {
          const [x, y, w, h] = f.bbox!
          return (
            <button
              key={f.id}
              type="button"
              title={`Explain: ${f.caption || f.whatItShows}`}
              aria-label={`Explain ${f.kind}${f.caption ? `: ${f.caption}` : ''}`}
              onClick={() => onExplain(f)}
              className="group pointer-events-auto absolute rounded border-2 border-indigo-500/70 bg-indigo-500/5 hover:bg-indigo-500/15 focus-visible:bg-indigo-500/15"
              style={{ left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` }}
            >
              <span className="absolute -top-6 start-0 rounded bg-indigo-600 px-1.5 py-0.5 text-xs whitespace-nowrap text-white opacity-90 group-hover:opacity-100">
                Explain {f.kind}
              </span>
            </button>
          )
        })}
    </div>
  )
}
