// What kind of file was dropped, from its name and first bytes. Everything that
// isn't a PDF is converted to one in the browser (convert/index.ts), so the reader,
// search and tutor keep working on PDFs only.

export type FileKind = 'pdf' | 'pptx' | 'docx' | 'image' | 'text' | 'markdown'

export type Detected =
  | { ok: true; kind: FileKind; mime?: string }
  | { ok: false; reason: string }

/** Accepted extensions, for the file picker's `accept`. */
export const ACCEPT = [
  '.pdf',
  '.pptx',
  '.docx',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.txt',
  '.md',
  '.markdown',
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'text/plain',
  'text/markdown',
].join(',')

const ext = (name: string) => (/\.([a-z0-9]+)$/i.exec(name)?.[1] ?? '').toLowerCase()

const startsWith = (head: Uint8Array, bytes: number[], at = 0) => bytes.every((b, i) => head[at + i] === b)

function isUtf8Text(head: Uint8Array): boolean {
  if (head.some((b) => b === 0)) return false
  try {
    // Ignore a multi-byte character cut off at the end of the sample.
    new TextDecoder('utf-8', { fatal: true }).decode(head.length > 4 ? head.subarray(0, head.length - 4) : head)
    return true
  } catch {
    return false
  }
}

/** `head` = the first few KB of the file. */
export function detectFile(name: string, head: Uint8Array): Detected {
  const e = ext(name)
  const isZip = startsWith(head, [0x50, 0x4b, 0x03, 0x04])
  const isOle = startsWith(head, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])

  if (new TextDecoder('latin1').decode(head.subarray(0, 1024)).includes('%PDF-')) return { ok: true, kind: 'pdf' }
  if (e === 'pptx' || e === 'docx') {
    if (!isZip) return { ok: false, reason: `This .${e} file is damaged or not really a .${e}.` }
    return { ok: true, kind: e }
  }
  if (isOle || ['ppt', 'pps', 'pot', 'doc', 'dot'].includes(e)) {
    return {
      ok: false,
      reason: 'Old Office formats (.ppt, .doc) can’t be read here. Open it in PowerPoint or Word and save as .pptx / .docx, or export a PDF.',
    }
  }
  if (startsWith(head, [0x89, 0x50, 0x4e, 0x47])) return { ok: true, kind: 'image', mime: 'image/png' }
  if (startsWith(head, [0xff, 0xd8, 0xff])) return { ok: true, kind: 'image', mime: 'image/jpeg' }
  if (startsWith(head, [0x47, 0x49, 0x46, 0x38])) return { ok: true, kind: 'image', mime: 'image/gif' }
  if (startsWith(head, [0x52, 0x49, 0x46, 0x46]) && startsWith(head, [0x57, 0x45, 0x42, 0x50], 8)) {
    return { ok: true, kind: 'image', mime: 'image/webp' }
  }
  if (['txt', 'md', 'markdown'].includes(e)) {
    if (!isUtf8Text(head)) return { ok: false, reason: 'This text file isn’t UTF-8 text.' }
    return { ok: true, kind: e === 'txt' ? 'text' : 'markdown' }
  }
  if (['odt', 'odp', 'rtf', 'pages', 'key', 'xlsx', 'xls', 'csv', 'epub'].includes(e)) {
    return { ok: false, reason: `.${e} files aren’t supported yet. Export it as PDF (or save as .pptx / .docx) and add that.` }
  }
  return { ok: false, reason: 'This file type isn’t supported. Add a PDF, PowerPoint (.pptx), Word (.docx), image, or text file.' }
}

/** Short label for the document list ("from PowerPoint"). */
export function kindLabel(kind: FileKind): string {
  return { pdf: 'PDF', pptx: 'PowerPoint', docx: 'Word', image: 'image', text: 'text', markdown: 'Markdown' }[kind]
}
