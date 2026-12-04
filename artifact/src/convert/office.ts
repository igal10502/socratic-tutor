// Render PowerPoint, Word and text files into the page (offscreen) so each slide or
// page can be captured. Browser only: needs real layout. Nothing here runs scripts
// from the file; the libraries build DOM from the XML.
import 'katex/dist/katex.min.css'
import { renderMarkdown } from '../render/markdown.ts'

/** A4 at 96 dpi, for documents without their own page size. */
export const A4_PX = { width: 794, height: 1123 }
export const SLIDE_WIDTH_PX = 960

/** An offscreen host: laid out and painted (capture needs that), but out of view. */
export function offscreenHost(): HTMLElement {
  const host = document.createElement('div')
  host.setAttribute('aria-hidden', 'true')
  host.style.cssText = 'position:fixed;left:-30000px;top:0;z-index:-1;pointer-events:none;background:#fff;color:#000'
  document.body.append(host)
  return host
}

/** Wait for fonts, images and two frames so layout is final. */
export async function settle(root: HTMLElement): Promise<void> {
  await document.fonts?.ready
  const imgs = [...root.querySelectorAll('img')].filter((i) => !i.complete)
  await Promise.all(
    imgs.map(
      (i) =>
        new Promise<void>((resolve) => {
          i.addEventListener('load', () => resolve(), { once: true })
          i.addEventListener('error', () => resolve(), { once: true })
        }),
    ),
  )
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
}

/**
 * Wait until nothing in `root` has changed for `quietMs` (charts draw over several
 * frames after the slide is inserted), up to `maxMs`.
 */
export function quiet(root: HTMLElement, quietMs = 300, maxMs = 3000): Promise<void> {
  return new Promise((resolve) => {
    let timer = setTimeout(done, quietMs)
    const cap = setTimeout(done, maxMs)
    const obs = new MutationObserver(() => {
      clearTimeout(timer)
      timer = setTimeout(done, quietMs)
    })
    obs.observe(root, { subtree: true, childList: true, attributes: true, characterData: true })
    function done() {
      obs.disconnect()
      clearTimeout(timer)
      clearTimeout(cap)
      resolve()
    }
  })
}

export function frames(n: number): Promise<void> {
  return new Promise((resolve) => {
    const step = (left: number) => (left <= 0 ? resolve() : requestAnimationFrame(() => step(left - 1)))
    step(n)
  })
}

/** pptx-preview gives untitled charts a Chinese placeholder title ("Chart title"); remove it. */
export function dropPlaceholderTitles(root: HTMLElement): void {
  for (const t of root.querySelectorAll('svg text')) if (t.textContent?.trim() === '图表标题') t.remove()
}

/**
 * Some generators list parts in [Content_Types].xml that the file doesn't contain;
 * pptx-preview then finds no slides. Drop those entries (PLATFORM-NOTES D-23).
 */
export async function normalizePptx(bytes: ArrayBuffer): Promise<ArrayBuffer> {
  const { default: JSZip } = await import('jszip')
  const zip = await JSZip.loadAsync(bytes)
  const entry = zip.file('[Content_Types].xml')
  if (!entry) return bytes
  const xml = await entry.async('string')
  let changed = false
  const fixed = xml.replace(/<Override\s+PartName="\/([^"]+)"[^>]*\/>/g, (whole, part: string) => {
    if (zip.file(decodeURIComponent(part))) return whole
    changed = true
    return ''
  })
  if (!changed) return bytes
  zip.file('[Content_Types].xml', fixed)
  return zip.generateAsync({ type: 'arraybuffer' })
}

export interface SlideDeck {
  count: number
  /** Render slide i (0-based) into the host and return its element. */
  render(i: number): Promise<HTMLElement>
  destroy(): void
}

export async function openPptx(host: HTMLElement, bytes: ArrayBuffer): Promise<SlideDeck> {
  const { init } = await import('pptx-preview')
  const clean = await normalizePptx(bytes)
  // Load once to learn the slide size, then render at 960 px wide in that shape.
  const probe = init(host, { width: SLIDE_WIDTH_PX, height: 540, mode: 'slide' })
  const deck = await probe.load(clean)
  const ratio = deck.width > 0 && deck.height > 0 ? deck.height / deck.width : 9 / 16
  probe.destroy?.()
  host.replaceChildren()
  const viewer = init(host, { width: SLIDE_WIDTH_PX, height: Math.round(SLIDE_WIDTH_PX * ratio), mode: 'slide' })
  await viewer.load(clean)
  return {
    count: viewer.slideCount,
    async render(i) {
      viewer.renderSingleSlide(i)
      await settle(host)
      // Charts (and SVG shapes) finish drawing a few frames later.
      // Animation frames pause while the page is hidden, so this also waits for the
      // tab to be visible again before capturing (D-24).
      if (host.querySelector('svg, canvas')) {
        await quiet(host)
        await frames(3)
        await quiet(host, 150)
      }
      dropPlaceholderTitles(host)
      const el = host.querySelector<HTMLElement>(`.pptx-preview-slide-wrapper-${i}`)
      if (!el) throw new Error(`slide ${i + 1} did not render`)
      return el
    },
    destroy: () => viewer.destroy?.(),
  }
}

export interface RenderedPage {
  el: HTMLElement
  /** The page's nominal height in CSS px; taller content is split into several pages. */
  pageHeight: number
}

export async function renderDocx(host: HTMLElement, bytes: ArrayBuffer): Promise<RenderedPage[]> {
  const { renderAsync } = await import('docx-preview')
  await renderAsync(bytes, host, host, {
    inWrapper: false,
    breakPages: true,
    ignoreLastRenderedPageBreak: false,
    ignoreWidth: false,
    ignoreHeight: false,
    renderHeaders: true,
    renderFooters: true,
    renderFootnotes: true,
    renderEndnotes: true,
    useBase64URL: true,
    experimental: false,
  })
  await settle(host)
  await quiet(host)
  return [...host.querySelectorAll<HTMLElement>('section.docx')].map((el) => {
    const minH = parseFloat(getComputedStyle(el).minHeight)
    return { el, pageHeight: Number.isFinite(minH) && minH > 200 ? minH : A4_PX.height }
  })
}

export async function renderText(host: HTMLElement, text: string, markdown: boolean): Promise<RenderedPage[]> {
  const page = document.createElement('div')
  page.dir = 'auto'
  page.style.cssText = `width:${A4_PX.width}px;box-sizing:border-box;padding:72px 80px;background:#fff;color:#111;font:15px/1.6 system-ui,sans-serif`
  if (markdown) {
    page.className = 'tutor-md'
    page.style.maxWidth = 'none'
    // Sanitized HTML (renderMarkdown runs DOMPurify).
    page.innerHTML = renderMarkdown(text)
  } else {
    page.style.whiteSpace = 'pre-wrap'
    page.textContent = text
  }
  // Tables and code blocks scroll in the tutor pane; on a page they must not show scrollbars.
  for (const el of page.querySelectorAll<HTMLElement>('table, pre, .math-block')) el.style.overflow = 'visible'
  for (const t of page.querySelectorAll<HTMLElement>('table')) t.style.display = 'table'
  host.append(page)
  await settle(host)
  return [{ el: page, pageHeight: A4_PX.height }]
}
