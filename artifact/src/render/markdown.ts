// Markdown from the tutor → sanitized HTML (SPEC.md 4.4: never render model output
// as raw HTML). [p.N] citations become links the reader handles; $…$ / $$…$$ become
// KaTeX (source shown as code if it doesn't parse); code is highlighted; ```mermaid
// blocks become placeholders that hydrateMermaid() validates and draws.
import DOMPurify from 'dompurify'
import hljs from 'highlight.js/lib/core'
import bash from 'highlight.js/lib/languages/bash'
import c from 'highlight.js/lib/languages/c'
import cpp from 'highlight.js/lib/languages/cpp'
import csharp from 'highlight.js/lib/languages/csharp'
import go from 'highlight.js/lib/languages/go'
import java from 'highlight.js/lib/languages/java'
import javascript from 'highlight.js/lib/languages/javascript'
import json from 'highlight.js/lib/languages/json'
import python from 'highlight.js/lib/languages/python'
import rust from 'highlight.js/lib/languages/rust'
import sql from 'highlight.js/lib/languages/sql'
import typescript from 'highlight.js/lib/languages/typescript'
import xml from 'highlight.js/lib/languages/xml'
import katex from 'katex'
import { Marked, type Tokens, type TokenizerAndRendererExtension } from 'marked'

for (const [name, lang] of Object.entries({ bash, c, cpp, csharp, go, java, javascript, json, python, rust, sql, typescript, xml })) {
  hljs.registerLanguage(name, lang)
}
hljs.registerAliases(['sh', 'shell', 'zsh'], { languageName: 'bash' })
hljs.registerAliases(['js', 'jsx'], { languageName: 'javascript' })
hljs.registerAliases(['ts', 'tsx'], { languageName: 'typescript' })
hljs.registerAliases(['py'], { languageName: 'python' })
hljs.registerAliases(['html', 'svg'], { languageName: 'xml' })
hljs.registerAliases(['c++', 'h', 'hpp'], { languageName: 'cpp' })
hljs.registerAliases(['cs', 'c#'], { languageName: 'csharp' })

export const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!)

function mathHtml(tex: string, display: boolean): string {
  try {
    return katex.renderToString(tex, { displayMode: display, throwOnError: true, output: 'html', trust: false, strict: 'ignore' })
  } catch {
    const code = `<code class="math-error" title="This formula could not be rendered">${escapeHtml(display ? `$$${tex}$$` : `$${tex}$`)}</code>`
    return display ? `<pre>${code}</pre>` : code
  }
}

const blockMath: TokenizerAndRendererExtension = {
  name: 'blockMath',
  level: 'block',
  start: (src) => src.indexOf('$$'),
  tokenizer(src) {
    const m = /^\$\$([\s\S]+?)\$\$(?:\n|$)/.exec(src)
    if (m) return { type: 'blockMath', raw: m[0], text: m[1].trim() }
  },
  renderer: (t) => `<div class="math-block">${mathHtml((t as Tokens.Generic).text as string, true)}</div>\n`,
}

const inlineMath: TokenizerAndRendererExtension = {
  name: 'inlineMath',
  level: 'inline',
  start: (src) => {
    const i = src.indexOf('$')
    return i === -1 ? undefined : i
  },
  tokenizer(src) {
    // $$…$$ inline, or $…$ with no space just inside the dollars and no digit right
    // after the closing one (so "$5 and $10" stays text).
    const m = /^\$\$([^$]+?)\$\$/.exec(src) ?? /^\$(?=\S)([^$\n]+?)(?<=\S)\$(?!\d)/.exec(src)
    if (m) return { type: 'inlineMath', raw: m[0], text: m[1], display: m[0].startsWith('$$') }
  },
  renderer: (t) => mathHtml((t as Tokens.Generic).text as string, Boolean((t as Tokens.Generic).display)),
}

export interface RenderOptions {
  /** href for a page citation; the click itself is handled by the component. */
  pageHref?: (page: number) => string
}

function citeExtension(opts: RenderOptions): TokenizerAndRendererExtension {
  return {
    name: 'cite',
    level: 'inline',
    start: (src) => {
      const i = src.search(/\[pp?\.\s?\d/)
      return i === -1 ? undefined : i
    },
    tokenizer(src) {
      const m = /^\[(pp?)\.\s?(\d{1,4})(?:\s?[-–]\s?(\d{1,4}))?\]/.exec(src)
      if (m) return { type: 'cite', raw: m[0], page: Number(m[2]), label: m[0].slice(1, -1) }
    },
    renderer: (t) => {
      const g = t as Tokens.Generic
      const href = opts.pageHref ? opts.pageHref(g.page as number) : '#'
      return `<a class="cite" data-page="${g.page as number}" href="${escapeHtml(href)}">${escapeHtml(g.label as string)}</a>`
    },
  }
}

function makeMarked(opts: RenderOptions): Marked {
  return new Marked({
    gfm: true,
    breaks: false,
    extensions: [blockMath, inlineMath, citeExtension(opts)],
    renderer: {
      code({ text, lang }: Tokens.Code) {
        const language = (lang ?? '').trim().split(/\s+/)[0].toLowerCase()
        if (language === 'mermaid') {
          return `<div class="mermaid-block"><pre><code>${escapeHtml(text)}</code></pre></div>\n`
        }
        const known = language && hljs.getLanguage(language)
        const body = known ? hljs.highlight(text, { language, ignoreIllegals: true }).value : escapeHtml(text)
        return `<pre><code class="hljs${known ? ` language-${escapeHtml(language)}` : ''}">${body}</code></pre>\n`
      },
    },
  })
}

/** Blocks that take their direction from their own text (F-23: a Hebrew paragraph under an English heading). */
const AUTO_DIR = new Set(['P', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'TD', 'TH', 'UL', 'OL', 'DT', 'DD', 'FIGCAPTION'])

let hooked = false
function purifier() {
  if (!hooked) {
    DOMPurify.addHook('afterSanitizeAttributes', (node) => {
      if (AUTO_DIR.has(node.tagName) && !node.hasAttribute('dir')) node.setAttribute('dir', 'auto')
      // Code is always left to right, whatever the language around it.
      if (node.tagName === 'PRE') node.setAttribute('dir', 'ltr')
    })
    // External links open in a new tab; every other href is dropped (SPEC.md 4.4).
    DOMPurify.addHook('afterSanitizeAttributes', (node) => {
      if (node.tagName === 'A') {
        const href = node.getAttribute('href') ?? ''
        if (node.classList.contains('cite') && href.startsWith('#')) return
        if (/^https:\/\//i.test(href)) {
          node.setAttribute('target', '_blank')
          node.setAttribute('rel', 'noopener noreferrer')
        } else node.removeAttribute('href')
      }
    })
    hooked = true
  }
  return DOMPurify
}

/** Markdown → sanitized HTML string. Safe to put in innerHTML. */
export function renderMarkdown(markdown: string, opts: RenderOptions = {}): string {
  const raw = makeMarked(opts).parse(markdown, { async: false }) as string
  return purifier().sanitize(raw, {
    USE_PROFILES: { html: true },
    ADD_ATTR: ['data-page', 'aria-hidden'],
    FORBID_TAGS: ['style', 'form', 'input', 'button', 'iframe', 'img'],
  })
}

/**
 * Draw every ```mermaid placeholder in `root`. Each source is validated with
 * mermaid.parse first; on failure the source stays visible as code, with a note.
 */
export async function hydrateMermaid(root: HTMLElement, dark: boolean): Promise<void> {
  const blocks = [...root.querySelectorAll<HTMLElement>('.mermaid-block:not([data-done])')]
  if (blocks.length === 0) return
  const { default: mermaid } = await import('mermaid')
  mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: dark ? 'dark' : 'default', htmlLabels: false })
  for (const [i, block] of blocks.entries()) {
    block.dataset.done = '1'
    // The source lives in the block's code text (attributes can't carry '-->').
    const src = block.querySelector('code')?.textContent ?? ''
    try {
      if (!(await mermaid.parse(src, { suppressErrors: true }))) throw new Error('invalid diagram')
      const { svg } = await mermaid.render(`mmd-${Date.now().toString(36)}-${i}`, src)
      const clean = DOMPurify.sanitize(svg, { USE_PROFILES: { svg: true, svgFilters: true } })
      const fig = document.createElement('div')
      fig.className = 'mermaid-svg'
      fig.innerHTML = clean
      block.replaceChildren(fig)
    } catch {
      const note = document.createElement('p')
      note.className = 'mermaid-error'
      note.textContent = 'This diagram could not be drawn; its source is shown instead.'
      block.append(note)
    }
  }
}
