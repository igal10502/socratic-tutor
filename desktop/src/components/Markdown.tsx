// Tutor output: sanitized Markdown with KaTeX, highlighted code, Mermaid (drawn
// once the answer is complete) and [p.N] citations that jump the reader (F-06).
import 'katex/dist/katex.min.css'
import { useEffect, useMemo, useRef } from 'react'
import { hydrateMermaid, renderMarkdown } from '../render/markdown.ts'

interface Props {
  text: string
  /** While true, diagrams are not drawn yet (the source would keep changing). */
  streaming?: boolean
  onCite?: (page: number) => void
  pageHref?: (page: number) => string
}

export function Markdown({ text, streaming, onCite, pageHref }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const html = useMemo(() => renderMarkdown(text, { pageHref }), [text, pageHref])

  useEffect(() => {
    if (streaming || !ref.current) return
    void hydrateMermaid(ref.current, document.documentElement.dataset.theme === 'dark')
  }, [html, streaming])

  return (
    <div
      ref={ref}
      dir="auto"
      className="tutor-md"
      onClick={(e) => {
        const a = (e.target as HTMLElement).closest('a.cite')
        if (!a || !onCite) return
        e.preventDefault()
        const n = Number(a.getAttribute('data-page'))
        if (n) onCite(n)
      }}
      // Sanitized by renderMarkdown (DOMPurify), never raw model output.
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}
