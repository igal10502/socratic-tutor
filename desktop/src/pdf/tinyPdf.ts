// Generate small PDFs in code, so no PDF is ever committed (SPEC.md 2.6).
// Same idea as backend/tests/pdf_factory.py, written for the browser.

export interface TinyPage {
  /** Lines of text, drawn top to bottom. ASCII only. A line may set its own size. */
  lines: Array<string | { text: string; size: number }>
  /** Font size for lines that don't set one. */
  fontSize?: number
  /** Draw this many small stroked rectangles (vector drawing content). */
  rects?: number
  /** 792 x 612 instead of 612 x 792. */
  landscape?: boolean
}

export interface TinyPdfOptions {
  pages: TinyPage[]
  /** Bookmarks: title -> 1-based page number. */
  outline?: Array<{ title: string; page: number }>
}

function escapePdfString(s: string): string {
  if (/[^\x20-\x7e]/.test(s)) throw new Error('tinyPdf only supports printable ASCII')
  return s.replace(/[\\()]/g, (c) => `\\${c}`)
}

/** Build a valid PDF (Helvetica text, optional outline) as bytes. */
export function makeTinyPdf({ pages, outline = [] }: TinyPdfOptions): Uint8Array {
  if (pages.length === 0) throw new Error('need at least one page')
  // Object numbers: 1 catalog, 2 pages, 3 font, 4 outlines root, then per page
  // (page, content), then one per outline item.
  const pageObj = (i: number) => 5 + i * 2
  const contentObj = (i: number) => 6 + i * 2
  const firstItem = 5 + pages.length * 2
  const objects = new Map<number, string>()

  const outlineRef = outline.length ? ' /Outlines 4 0 R /PageMode /UseOutlines' : ''
  objects.set(1, `<< /Type /Catalog /Pages 2 0 R${outlineRef} >>`)
  objects.set(2, `<< /Type /Pages /Kids [${pages.map((_, i) => `${pageObj(i)} 0 R`).join(' ')}] /Count ${pages.length} >>`)
  objects.set(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  objects.set(
    4,
    outline.length
      ? `<< /Type /Outlines /First ${firstItem} 0 R /Last ${firstItem + outline.length - 1} 0 R /Count ${outline.length} >>`
      : '<< /Type /Outlines /Count 0 >>',
  )

  pages.forEach((p, i) => {
    const [w, h] = p.landscape ? [792, 612] : [612, 792]
    let y = h - 40
    const textOps = p.lines.map((line) => {
      const { text, size } = typeof line === 'string' ? { text: line, size: p.fontSize ?? 18 } : line
      y -= size + 8
      return `BT /F1 ${size} Tf 40 ${y} Td (${escapePdfString(text)}) Tj ET`
    })
    const rectOps = Array.from({ length: p.rects ?? 0 }, (_, k) => `${40 + (k % 10) * 50} ${40 + Math.floor(k / 10) * 30} 40 20 re S`)
    const ops = [...textOps, ...rectOps].join('\n')
    objects.set(
      pageObj(i),
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Contents ${contentObj(i)} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`,
    )
    objects.set(contentObj(i), `<< /Length ${ops.length} >>\nstream\n${ops}\nendstream`)
  })

  outline.forEach((item, k) => {
    const n = firstItem + k
    const prev = k > 0 ? ` /Prev ${n - 1} 0 R` : ''
    const next = k < outline.length - 1 ? ` /Next ${n + 1} 0 R` : ''
    const page = Math.min(Math.max(item.page, 1), pages.length)
    objects.set(
      n,
      `<< /Title (${escapePdfString(item.title)}) /Parent 4 0 R${prev}${next} /Dest [${pageObj(page - 1)} 0 R /Fit] >>`,
    )
  })

  const count = firstItem + outline.length - 1
  let out = '%PDF-1.4\n'
  const offsets: number[] = []
  for (let n = 1; n <= count; n++) {
    offsets[n] = out.length
    out += `${n} 0 obj\n${objects.get(n)}\nendobj\n`
  }
  const xref = out.length
  out += `xref\n0 ${count + 1}\n0000000000 65535 f \n`
  for (let n = 1; n <= count; n++) out += `${String(offsets[n]).padStart(10, '0')} 00000 n \n`
  out += `trailer\n<< /Size ${count + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return new TextEncoder().encode(out)
}
