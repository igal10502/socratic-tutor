// Small helpers for reading OOXML with DOMParser, namespace-agnostic (by local name).

export const EMU_PER_PX = 9525 // 914400 EMU per inch / 96 px per inch
export const emu = (v: string | null | undefined, fallback = 0) => {
  const n = Number(v)
  return Number.isFinite(n) ? n / EMU_PER_PX : fallback
}
export const num = (v: string | null | undefined, fallback = 0) => {
  const n = Number(v)
  return v != null && v !== '' && Number.isFinite(n) ? n : fallback
}

export function parseXml(text: string): Document {
  return new DOMParser().parseFromString(text, 'application/xml')
}

/** Direct children with this local name. */
export function kids(el: Element | null | undefined, name: string): Element[] {
  if (!el) return []
  const out: Element[] = []
  for (const c of el.children) if (c.localName === name) out.push(c)
  return out
}

/** First direct child with this local name. */
export function kid(el: Element | null | undefined, name: string): Element | null {
  if (!el) return null
  for (const c of el.children) if (c.localName === name) return c
  return null
}

/** Follow a path of local names through direct children: path(sp, 'spPr', 'xfrm', 'off'). */
export function path(el: Element | null | undefined, ...names: string[]): Element | null {
  let cur: Element | null | undefined = el
  for (const n of names) cur = kid(cur, n)
  return cur ?? null
}

/** First descendant with this local name. */
export function find(el: Element | Document | null | undefined, name: string): Element | null {
  if (!el) return null
  const all = el.getElementsByTagNameNS('*', name)
  return all.length ? all[0] : null
}

export const attr = (el: Element | null | undefined, name: string): string | null => (el ? el.getAttribute(name) : null)

/** r:id style attributes (relationship ids) regardless of prefix. */
export function relId(el: Element | null | undefined, local = 'id'): string | null {
  if (!el) return null
  for (const a of el.attributes) if (a.localName === local && (a.prefix === 'r' || a.namespaceURI?.includes('relationships'))) return a.value
  return null
}
