// The parts of a .pptx we need: slides in order, each with its layout, master and
// theme; relationships; media. Everything is parsed lazily and cached.
import type JSZip from 'jszip'
import { attr, kid, kids, num, parseXml, path, relId } from './xml.ts'

export interface Rel {
  type: string
  target: string
  external: boolean
}

export interface Part {
  path: string
  doc: Document
  rels: Map<string, Rel>
}

export interface SlideRef {
  slide: Part
  layout: Part | null
  master: Part | null
  theme: Part | null
  hidden: boolean
}

export interface Deck {
  widthPx: number
  heightPx: number
  slides: SlideRef[]
  /** <p:defaultTextStyle> from presentation.xml. */
  defaultTextStyle: Element | null
  tableStyles: Document | null
  /** Media bytes by part path. */
  media(path: string): Promise<Uint8Array | null>
  part(path: string): Promise<Part | null>
}

/** Resolve a relationship target relative to the part that holds it. */
export function resolveTarget(fromPath: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1)
  const base = fromPath.split('/').slice(0, -1)
  for (const seg of target.split('/')) {
    if (seg === '..') base.pop()
    else if (seg !== '.' && seg !== '') base.push(seg)
  }
  return base.join('/')
}

export function relsPath(partPath: string): string {
  const parts = partPath.split('/')
  const file = parts.pop()!
  return [...parts, '_rels', `${file}.rels`].join('/')
}

export function parseRels(xml: string | null, fromPath: string): Map<string, Rel> {
  const rels = new Map<string, Rel>()
  if (!xml) return rels
  for (const r of kids(parseXml(xml).documentElement, 'Relationship')) {
    const id = attr(r, 'Id')
    const target = attr(r, 'Target') ?? ''
    const external = attr(r, 'TargetMode') === 'External'
    if (id) rels.set(id, { type: (attr(r, 'Type') ?? '').split('/').pop() ?? '', target: external ? target : resolveTarget(fromPath, target), external })
  }
  return rels
}

export async function openDeck(zip: JSZip): Promise<Deck> {
  const cache = new Map<string, Promise<Part | null>>()
  const text = async (p: string) => (await zip.file(p)?.async('string')) ?? null

  const part = (p: string): Promise<Part | null> => {
    let hit = cache.get(p)
    if (!hit) {
      hit = (async () => {
        const xml = await text(p)
        if (!xml) return null
        return { path: p, doc: parseXml(xml), rels: parseRels(await text(relsPath(p)), p) }
      })()
      cache.set(p, hit)
    }
    return hit
  }
  const relOf = (p: Part, type: string) => [...p.rels.values()].find((r) => r.type === type && !r.external)

  const pres = await part('ppt/presentation.xml')
  if (!pres) throw new Error('This file has no ppt/presentation.xml; it isn’t a PowerPoint deck.')
  const root = pres.doc.documentElement
  const sz = kid(root, 'sldSz')
  const widthPx = num(attr(sz, 'cx'), 12192000) / 9525
  const heightPx = num(attr(sz, 'cy'), 6858000) / 9525

  const slides: SlideRef[] = []
  for (const s of kids(kid(root, 'sldIdLst'), 'sldId')) {
    const rel = pres.rels.get(relId(s) ?? '')
    if (!rel) continue
    const slide = await part(rel.target)
    if (!slide) continue
    const layoutRel = relOf(slide, 'slideLayout')
    const layout = layoutRel ? await part(layoutRel.target) : null
    const masterRel = layout ? relOf(layout, 'slideMaster') : undefined
    const master = masterRel ? await part(masterRel.target) : null
    const themeRel = master ? relOf(master, 'theme') : undefined
    const theme = themeRel ? await part(themeRel.target) : null
    slides.push({ slide, layout, master, theme, hidden: attr(slide.doc.documentElement, 'show') === '0' })
  }

  const tsRel = relOf(pres, 'tableStyles')
  const tableStylesXml = tsRel ? await text(tsRel.target) : null

  return {
    widthPx,
    heightPx,
    slides,
    defaultTextStyle: kid(root, 'defaultTextStyle'),
    tableStyles: tableStylesXml ? parseXml(tableStylesXml) : null,
    media: async (p) => (await zip.file(p)?.async('uint8array')) ?? null,
    part,
  }
}

/** The <p:spTree> of a slide, layout or master part. */
export const spTree = (p: Part | null) => path(p?.doc.documentElement, 'cSld', 'spTree')
