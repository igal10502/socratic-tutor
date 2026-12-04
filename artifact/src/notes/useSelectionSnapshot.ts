// The text selected on the page, as a snapshot (F-14, F-15): its text, highlight
// boxes and where to show the bar. A click that clears the selection still acts on it.
import { useEffect, useState, type RefObject } from 'react'
import { mergeLineBoxes, rectToBox, type Box } from '../lib/box.ts'

export interface SelectionSnapshot {
  text: string
  boxes: Box[]
  /** Where to put the bar, in pixels inside the page element. */
  at: { x: number; y: number }
}

function snapshot(page: HTMLElement): SelectionSnapshot | null {
  const sel = document.getSelection()
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null
  const range = sel.getRangeAt(0)
  if (!page.contains(range.commonAncestorContainer)) return null
  const text = sel.toString().trim()
  if (!text) return null
  const pr = page.getBoundingClientRect()
  const boxes = mergeLineBoxes([...range.getClientRects()].map((r) => rectToBox(r, pr)).filter((b): b is Box => !!b))
  if (!boxes.length) return null
  const first = range.getBoundingClientRect()
  return { text, boxes, at: { x: Math.max(0, first.left - pr.left), y: Math.max(0, first.top - pr.top) } }
}

export function useSelectionSnapshot(pageRef: RefObject<HTMLElement | null>, enabled: boolean): [SelectionSnapshot | null, () => void] {
  const [snap, setSnap] = useState<SelectionSnapshot | null>(null)
  useEffect(() => {
    if (!enabled) return
    let t: ReturnType<typeof setTimeout> | undefined
    const onChange = () => {
      clearTimeout(t)
      // Wait for the drag to settle before showing the bar.
      t = setTimeout(() => setSnap(pageRef.current ? snapshot(pageRef.current) : null), 180)
    }
    document.addEventListener('selectionchange', onChange)
    return () => {
      clearTimeout(t)
      document.removeEventListener('selectionchange', onChange)
    }
  }, [pageRef, enabled])
  return [enabled ? snap : null, () => setSnap(null)]
}
