// Copied from frontend/src/components/Snippet.tsx. Hits are rendered as text in
// <mark>, never as HTML.
import { HL_END as END, HL_START as START } from '../search/index.ts'

/** Renders a search snippet, turning \u0002…\u0003 markers into <mark>. */
export function Snippet({ text }: { text: string }) {
  const parts: { text: string; hit: boolean }[] = []
  let rest = text
  while (rest) {
    const s = rest.indexOf(START)
    if (s === -1) {
      parts.push({ text: rest, hit: false })
      break
    }
    if (s > 0) parts.push({ text: rest.slice(0, s), hit: false })
    const e = rest.indexOf(END, s + 1)
    const end = e === -1 ? rest.length : e
    parts.push({ text: rest.slice(s + 1, end), hit: true })
    rest = e === -1 ? '' : rest.slice(e + 1)
  }
  return (
    <span dir="auto">
      {parts.map((p, i) =>
        p.hit ? (
          <mark key={i} className="rounded bg-amber-200 px-0.5 text-inherit dark:bg-amber-500/40">
            {p.text}
          </mark>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </span>
  )
}
