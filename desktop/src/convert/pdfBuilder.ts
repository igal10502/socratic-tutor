// Build a PDF from page images plus an invisible text layer (rendering mode 3), so a
// converted PowerPoint or Word file reads like any PDF: the reader shows the image,
// pdf.js still finds the text for search, selection, the outline heuristic (font
// sizes) and the tutor's context. Fonts: Noto Sans + Noto Sans Hebrew, subset.
import fontkit from '@pdf-lib/fontkit'
import { PDFDocument, popGraphicsState, pushGraphicsState, setTextRenderingMode, TextRenderingMode, type PDFFont } from 'pdf-lib'

/** A line of text on the page, in points, origin top-left. */
export interface TextRun {
  text: string
  x: number
  y: number
  w: number
  h: number
}

export interface PageImage {
  /** JPEG or PNG bytes. */
  image: Uint8Array
  format: 'jpeg' | 'png'
  widthPt: number
  heightPt: number
  runs: TextRun[]
}

export interface Fonts {
  latin: Uint8Array
  hebrew: Uint8Array
}

const HEBREW = /[֐-׿יִ-ﭏ]/
/** Line box height ≈ 1.25 × font size for typical slide and document text. */
const LINE_TO_FONT = 1 / 1.25

/** Split into runs of Hebrew / non-Hebrew characters (spaces join the current run). */
export function scriptSegments(text: string): Array<{ text: string; hebrew: boolean }> {
  const out: Array<{ text: string; hebrew: boolean }> = []
  for (const ch of text) {
    const heb = HEBREW.test(ch)
    const last = out[out.length - 1]
    if (last && (last.hebrew === heb || ch === ' ')) last.text += ch
    else out.push({ text: ch, hebrew: heb })
  }
  return out
}

/** Keep only characters the font can draw; others become spaces. */
function drawable(text: string, charset: Set<number>): string {
  let s = ''
  for (const ch of text) s += charset.has(ch.codePointAt(0)!) ? ch : ' '
  return s
}

export async function buildPdf(pages: PageImage[], fonts: Fonts, title?: string): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  pdf.registerFontkit(fontkit)
  if (title) pdf.setTitle(title)
  pdf.setProducer('StudyDesk (converted in the browser)')
  let latin: PDFFont | null = null
  let hebrew: PDFFont | null = null
  let latinSet = new Set<number>()
  let hebrewSet = new Set<number>()
  const needsText = pages.some((p) => p.runs.length > 0)
  if (needsText) {
    latin = await pdf.embedFont(fonts.latin, { subset: true })
    hebrew = await pdf.embedFont(fonts.hebrew, { subset: true })
    latinSet = new Set(latin.getCharacterSet())
    hebrewSet = new Set(hebrew.getCharacterSet())
  }

  for (const p of pages) {
    const page = pdf.addPage([p.widthPt, p.heightPt])
    const img = p.format === 'png' ? await pdf.embedPng(p.image) : await pdf.embedJpg(p.image)
    page.drawImage(img, { x: 0, y: 0, width: p.widthPt, height: p.heightPt })
    if (!p.runs.length || !latin || !hebrew) continue
    page.pushOperators(pushGraphicsState(), setTextRenderingMode(TextRenderingMode.Invisible))
    for (const run of p.runs) {
      const text = run.text.replace(/\s+/g, ' ').trim()
      if (!text || run.h <= 0) continue
      let size = Math.max(1, run.h * LINE_TO_FONT)
      const segs = scriptSegments(text).map((s) => ({
        text: drawable(s.text, s.hebrew ? hebrewSet : latinSet),
        font: s.hebrew ? hebrew! : latin!,
      }))
      // Shrink to the measured width so neighbouring columns don't overlap.
      const natural = segs.reduce((n, s) => n + s.font.widthOfTextAtSize(s.text, size), 0)
      if (natural > run.w * 1.05 && natural > 0) size = Math.max(1, (size * run.w) / natural)
      const baseline = p.heightPt - (run.y + run.h * 0.8)
      let x = run.x
      for (const s of segs) {
        if (!s.text) continue
        page.drawText(s.text, { x, y: baseline, size, font: s.font })
        x += s.font.widthOfTextAtSize(s.text, size)
      }
    }
    page.pushOperators(popGraphicsState())
  }
  return pdf.save({ useObjectStreams: true })
}
