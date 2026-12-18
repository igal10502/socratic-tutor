// Course material for course-wide calls (final assessment, study aids): the text of
// each subskill's pages, from whichever documents they are in. PDFs are opened only
// for this and closed again; text from scanned pages comes from what Claude read.
import type { PDFDocumentProxy } from 'pdfjs-dist'
import type { Course, Repo, Skill, StudyDoc } from '../lib/model.ts'
import { loadPdf } from '../pdf/pdfjs.ts'
import { isTextless, pageText } from '../pdf/render.ts'
import type { Platform } from '../platform/types.ts'
import { validateVision, type CourseContext } from './calls.ts'

/** Context for a course-wide call: every subskill's level. */
export const ctxFor = (c: Course, skills: Skill[]): CourseContext => ({
  name: c.name,
  mode: c.mode,
  teachingLanguage: c.teachingLanguage,
  levels: skills.map((s) => ({ name: s.name, level: s.level })),
})

export interface SkillMaterial {
  slug: string
  name: string
  level: number
  /** [document name, page, text], at most `pagesPerSkill` pages. */
  pages: Array<{ doc: string; n: number; text: string }>
}

export interface MaterialOptions {
  pagesPerSkill?: number
  charsPerPage?: number
  signal?: AbortSignal
  onProgress?: (done: number, total: number) => void
}

export async function loadCourseMaterial(
  deps: { platform: Platform; repo: Repo },
  skills: Skill[],
  docs: StudyDoc[],
  opts: MaterialOptions = {},
): Promise<SkillMaterial[]> {
  const perSkill = opts.pagesPerSkill ?? 2
  const perPage = opts.charsPerPage ?? 1500
  const wanted = new Map<string, Set<number>>()
  for (const s of skills) {
    for (const ref of s.pages.filter((r) => docs.some((d) => d.id === r.doc)).slice(0, perSkill)) {
      if (!wanted.has(ref.doc)) wanted.set(ref.doc, new Set())
      wanted.get(ref.doc)!.add(ref.n)
    }
  }
  const texts = new Map<string, string>() // `${doc}:${n}` -> text
  let done = 0
  opts.onProgress?.(0, wanted.size)
  for (const [docId, pages] of wanted) {
    if (opts.signal?.aborted) throw { code: 'cancelled', message: 'cancelled' }
    const doc = docs.find((d) => d.id === docId)!
    let task: ReturnType<typeof loadPdf> | null = null
    try {
      const [bytes, records] = await Promise.all([deps.platform.files.load(doc.assetId), deps.repo.listPages(docId).catch(() => [])])
      task = loadPdf(bytes)
      const pdf: PDFDocumentProxy = await task.promise
      for (const n of pages) {
        if (n > pdf.numPages) continue
        let text = await pageText(pdf, n).catch(() => '')
        if (isTextless(text)) text = validateVision(records.find((r) => r.n === n)?.vision)?.ocrText ?? text
        texts.set(`${docId}:${n}`, text.replace(/\s+/g, ' ').trim().slice(0, perPage))
      }
    } catch {
      // A document that can't be opened just contributes no text.
    } finally {
      void task?.destroy()
    }
    opts.onProgress?.(++done, wanted.size)
  }
  return skills.map((s) => ({
    slug: s.slug,
    name: s.name,
    level: s.level,
    pages: s.pages
      .filter((r) => texts.has(`${r.doc}:${r.n}`))
      .slice(0, perSkill)
      .map((r) => ({ doc: docs.find((d) => d.id === r.doc)!.filename, n: r.n, text: texts.get(`${r.doc}:${r.n}`)! })),
  }))
}

/** Material as prompt text, one section per subskill, cut to `max` characters. */
export function materialText(material: SkillMaterial[], max = 24_000): string {
  const parts = material.map((m) => {
    const pages = m.pages.length ? m.pages.map((p) => `[${p.doc}, p.${p.n}] ${p.text}`).join('\n') : '(no page text)'
    return `### ${m.name} (level ${m.level}/5)\n${pages}`
  })
  const all = parts.join('\n\n')
  return all.length > max ? `${all.slice(0, max)}\n[…truncated]` : all
}
