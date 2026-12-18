// A PDF opened without saving (A-02): kept in memory for this page load only.
export interface LocalPdf {
  name: string
  bytes: ArrayBuffer
  /** Set when the file was converted to PDF (all page images): visuals judged from the rendered content. */
  visualPages?: number[]
}

let current: LocalPdf | null = null

export function setLocalPdf(pdf: LocalPdf | null): void {
  current = pdf
}

export function getLocalPdf(): LocalPdf | null {
  return current
}
