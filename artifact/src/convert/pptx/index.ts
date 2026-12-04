// StudyDesk's own PowerPoint renderer: reads the slide XML and draws each slide
// straight onto a canvas (no DOM, no screenshots), so conversion is fast and
// masters, layouts, placeholders, cropping and rotated text follow PowerPoint.
import { openDeck } from './package.ts'
import { renderSlide, type ImageCache, type SlideResult } from './render.ts'

export interface Presentation {
  widthPx: number
  heightPx: number
  /** Visible slides (hidden ones are skipped). */
  count: number
  /** Draw visible slide i into the canvas at `scale` (canvas px per slide px). */
  render(i: number, canvas: HTMLCanvasElement, scale: number): Promise<SlideResult>
}

export async function openPresentation(bytes: ArrayBuffer): Promise<Presentation> {
  const { default: JSZip } = await import('jszip')
  const zip = await JSZip.loadAsync(bytes)
  const deck = await openDeck(zip)
  const visible = deck.slides.map((s, i) => ({ s, i })).filter(({ s }) => !s.hidden)
  const images: ImageCache = new Map()
  return {
    widthPx: deck.widthPx,
    heightPx: deck.heightPx,
    count: visible.length,
    render: (i, canvas, scale) => renderSlide(deck, visible[i].i, canvas, scale, images),
  }
}
