// Copied from frontend/src/lib/reader.ts (OutlineItem now comes from lib/model.ts).
import { clamp } from './format.ts'
import type { OutlineItem } from './model.ts'

export const ZOOM_STEPS = [0.5, 0.67, 0.8, 1, 1.25, 1.5, 2, 3]

export function stepZoom(zoom: number, dir: 1 | -1): number {
  const i = ZOOM_STEPS.indexOf(zoom)
  return ZOOM_STEPS[clamp((i === -1 ? ZOOM_STEPS.indexOf(1) : i) + dir, 0, ZOOM_STEPS.length - 1)]
}

/** Index of the outline entry the reader is currently inside (-1 before the first). */
export function activeOutlineIndex(outline: OutlineItem[], page: number): number {
  let active = -1
  outline.forEach((item, i) => {
    if (item.page <= page) active = i
  })
  return active
}

// Per-browser conveniences only (SPEC.md 4.4); durable state lives in the store.
export function readPref<T extends string>(key: string, fallback: T, allowed: readonly T[]): T {
  try {
    const v = localStorage.getItem(key) as T | null
    return v && allowed.includes(v) ? v : fallback
  } catch {
    return fallback
  }
}

export function writePref(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* private mode, blocked storage */
  }
}
