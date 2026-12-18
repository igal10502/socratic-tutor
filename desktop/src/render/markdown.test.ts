import { describe, expect, it } from 'vitest'
import { renderMarkdown } from './markdown.ts'

const html = (md: string) => {
  const div = document.createElement('div')
  div.innerHTML = renderMarkdown(md, { pageHref: (n) => `#doc-x-p${n}` })
  return div
}

describe('renderMarkdown', () => {
  it('turns [p.N] citations into links', () => {
    const d = html('See [p.4] and [pp.7-9], not [link](javascript:alert(1)).')
    const cites = [...d.querySelectorAll('a.cite')]
    expect(cites.map((a) => [a.textContent, a.getAttribute('data-page'), a.getAttribute('href')])).toEqual([
      ['p.4', '4', '#doc-x-p4'],
      ['pp.7-9', '7', '#doc-x-p7'],
    ])
    const other = [...d.querySelectorAll('a:not(.cite)')]
    expect(other).toHaveLength(1)
    expect(other[0].hasAttribute('href')).toBe(false)
  })

  it('keeps https links, opening in a new tab', () => {
    const a = html('[docs](https://example.org/x)').querySelector('a')!
    expect(a.getAttribute('href')).toBe('https://example.org/x')
    expect(a.getAttribute('target')).toBe('_blank')
    expect(a.getAttribute('rel')).toContain('noopener')
  })

  it('strips raw HTML that could run code', () => {
    const d = html('<script>alert(1)</script><img src=x onerror=alert(1)><b onclick="x()">bold</b><style>*{}</style>')
    expect(d.querySelector('script, img, style')).toBeNull()
    expect(d.querySelector('b')?.getAttribute('onclick')).toBeNull()
    expect(d.textContent).toContain('bold')
  })

  it('renders math with KaTeX and leaves prices alone', () => {
    const d = html('Time is $O(n \\log n)$, costs $5 and $10.\n\n$$\\sum_{i=1}^n i$$')
    expect(d.querySelectorAll('.katex')).toHaveLength(2)
    expect(d.querySelector('.math-block .katex-display')).not.toBeNull()
    expect(d.textContent).toContain('costs $5 and $10')
  })

  it('shows bad math as its source instead of failing', () => {
    const d = html('Broken: $\\frac{1}{$ here.')
    expect(d.querySelector('code.math-error')?.textContent).toBe('$\\frac{1}{$')
  })

  it('highlights code and keeps mermaid source for drawing later', () => {
    const d = html('```python\ndef f(): return 1\n```\n\n```mermaid\nflowchart LR\n  A-->B\n```')
    expect(d.querySelector('code.language-python .hljs-keyword')?.textContent).toBe('def')
    const m = d.querySelector<HTMLElement>('.mermaid-block')!
    expect(m.querySelector('code')?.textContent).toBe('flowchart LR\n  A-->B')
  })

  it('escapes model text inside code', () => {
    const d = html('```\n<script>x</script>\n```')
    expect(d.querySelector('script')).toBeNull()
    expect(d.querySelector('code')?.textContent).toBe('<script>x</script>')
  })
})

describe('right-to-left text (F-23)', () => {
  it('lets each block take its own direction and keeps code left to right', () => {
    const html = renderMarkdown('## Round robin\n\nכל תהליך רץ עד $q$ מילישניות. [p.2]\n\n- ראשון\n- second\n\n```python\nx = 1\n```')
    expect(html).toContain('<h2 dir="auto">Round robin</h2>')
    expect(html).toMatch(/<p dir="auto">כל תהליך/)
    expect(html).toContain('<ul dir="auto">')
    expect(html).toContain('<li dir="auto">ראשון</li>')
    expect(html).toMatch(/<pre dir="ltr">/)
  })
})
