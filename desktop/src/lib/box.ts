// Boxes on a page as fractions of its size ([x, y, w, h], top-left origin), for
// "drag a box to explain" (F-32) and highlights (F-15).

export type Box = [number, number, number, number]

const clamp01 = (n: number) => Math.min(1, Math.max(0, n))

/** Smallest box worth explaining: 2% of the page in each direction. */
export const MIN_BOX = 0.02

/**
 * The box between two points (pixels inside an element of size w × h), as
 * fractions, in either drag direction. Null when it is too small to mean anything.
 */
export function boxFromDrag(a: { x: number; y: number }, b: { x: number; y: number }, w: number, h: number): Box | null {
  if (w <= 0 || h <= 0) return null
  const x0 = clamp01(Math.min(a.x, b.x) / w)
  const y0 = clamp01(Math.min(a.y, b.y) / h)
  const x1 = clamp01(Math.max(a.x, b.x) / w)
  const y1 = clamp01(Math.max(a.y, b.y) / h)
  if (x1 - x0 < MIN_BOX || y1 - y0 < MIN_BOX) return null
  return [x0, y0, x1 - x0, y1 - y0]
}

/** A client rectangle inside a page element, as a fractional box (clipped to the page). */
export function rectToBox(r: { left: number; top: number; width: number; height: number }, page: { left: number; top: number; width: number; height: number }): Box | null {
  if (page.width <= 0 || page.height <= 0 || r.width <= 0 || r.height <= 0) return null
  const x0 = clamp01((r.left - page.left) / page.width)
  const y0 = clamp01((r.top - page.top) / page.height)
  const x1 = clamp01((r.left + r.width - page.left) / page.width)
  const y1 = clamp01((r.top + r.height - page.top) / page.height)
  if (x1 <= x0 || y1 <= y0) return null
  return [x0, y0, x1 - x0, y1 - y0]
}

/**
 * Selection rectangles → highlight boxes: drop tiny ones and merge boxes on the same
 * line that touch, so a highlighted line is one box. At most `max` boxes.
 */
export function mergeLineBoxes(boxes: Box[], max = 60): Box[] {
  const sorted = boxes.filter((b) => b[2] > 0.002 && b[3] > 0.002).sort((a, b) => a[1] - b[1] || a[0] - b[0])
  const out: Box[] = []
  for (const b of sorted) {
    const last = out[out.length - 1]
    const sameLine = last && Math.abs(last[1] - b[1]) < Math.min(last[3], b[3]) * 0.5
    if (last && sameLine && b[0] <= last[0] + last[2] + 0.01) {
      const x0 = Math.min(last[0], b[0])
      const y0 = Math.min(last[1], b[1])
      const x1 = Math.max(last[0] + last[2], b[0] + b[2])
      const y1 = Math.max(last[1] + last[3], b[1] + b[3])
      out[out.length - 1] = [x0, y0, x1 - x0, y1 - y0]
    } else out.push(b)
  }
  return out.slice(0, max)
}
