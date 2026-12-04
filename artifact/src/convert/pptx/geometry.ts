// Shape outlines: DrawingML preset geometries (the common ones exactly, the rest
// approximated) and custom geometry paths. Drawn into any Path2D-like sink.
import { attr, kid, kids, num } from './xml.ts'

export interface PathSink {
  moveTo(x: number, y: number): void
  lineTo(x: number, y: number): void
  bezierCurveTo(c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number): void
  quadraticCurveTo(cx: number, cy: number, x: number, y: number): void
  ellipse(x: number, y: number, rx: number, ry: number, rotation: number, start: number, end: number, ccw?: boolean): void
  closePath(): void
}

export interface Geometry {
  /** False for lines and connectors: stroke only. */
  fillable: boolean
  draw(p: PathSink): void
}

/** Preset adjust values from <a:avLst><a:gd name="adj" fmla="val 25000"/>. */
export function adjustValues(prstGeom: Element | null): Record<string, number> {
  const out: Record<string, number> = {}
  for (const gd of kids(kid(prstGeom, 'avLst'), 'gd')) {
    const m = /^val\s+(-?\d+)/.exec(attr(gd, 'fmla') ?? '')
    const name = attr(gd, 'name')
    if (m && name) out[name] = Number(m[1])
  }
  return out
}

const poly = (p: PathSink, pts: Array<[number, number]>) => {
  pts.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y)))
  p.closePath()
}

const LINES = new Set(['line', 'straightConnector1', 'bentConnector2', 'bentConnector3', 'bentConnector4', 'curvedConnector2', 'curvedConnector3', 'curvedConnector4', 'arc', 'leftBracket', 'rightBracket', 'leftBrace', 'rightBrace', 'bracketPair', 'bracePair'])

export function presetGeometry(name: string, w: number, h: number, adj: Record<string, number> = {}): Geometry {
  const ss = Math.min(w, h)
  const a = (key: string, def: number) => (adj[key] ?? def) / 100000
  const rect = (p: PathSink) => poly(p, [[0, 0], [w, 0], [w, h], [0, h]])
  const roundRect = (r: number) => (p: PathSink) => {
    r = Math.min(r, w / 2, h / 2)
    p.moveTo(r, 0)
    p.lineTo(w - r, 0)
    p.quadraticCurveTo(w, 0, w, r)
    p.lineTo(w, h - r)
    p.quadraticCurveTo(w, h, w - r, h)
    p.lineTo(r, h)
    p.quadraticCurveTo(0, h, 0, h - r)
    p.lineTo(0, r)
    p.quadraticCurveTo(0, 0, r, 0)
    p.closePath()
  }
  const ellipse = (p: PathSink) => {
    p.moveTo(w, h / 2)
    p.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, Math.PI * 2)
    p.closePath()
  }
  const arrowR = (p: PathSink) => {
    const head = Math.min(w, ss * a('adj2', 50000))
    const shaft = (h * a('adj1', 50000)) / 2
    poly(p, [[0, h / 2 - shaft], [w - head, h / 2 - shaft], [w - head, 0], [w, h / 2], [w - head, h], [w - head, h / 2 + shaft], [0, h / 2 + shaft]])
  }
  const arrowL = (p: PathSink) => {
    const head = Math.min(w, ss * a('adj2', 50000))
    const shaft = (h * a('adj1', 50000)) / 2
    poly(p, [[w, h / 2 - shaft], [head, h / 2 - shaft], [head, 0], [0, h / 2], [head, h], [head, h / 2 + shaft], [w, h / 2 + shaft]])
  }
  const arrowU = (p: PathSink) => {
    const head = Math.min(h, ss * a('adj2', 50000))
    const shaft = (w * a('adj1', 50000)) / 2
    poly(p, [[w / 2 - shaft, h], [w / 2 - shaft, head], [0, head], [w / 2, 0], [w, head], [w / 2 + shaft, head], [w / 2 + shaft, h]])
  }
  const arrowD = (p: PathSink) => {
    const head = Math.min(h, ss * a('adj2', 50000))
    const shaft = (w * a('adj1', 50000)) / 2
    poly(p, [[w / 2 - shaft, 0], [w / 2 + shaft, 0], [w / 2 + shaft, h - head], [w, h - head], [w / 2, h], [0, h - head], [w / 2 - shaft, h - head]])
  }

  const fill = (draw: (p: PathSink) => void): Geometry => ({ fillable: true, draw })
  switch (name) {
    case 'rect':
    case 'flowChartProcess':
    case 'flowChartPredefinedProcess':
    case 'flowChartInternalStorage':
    case 'textBox':
    case 'wedgeRectCallout':
      return fill(rect)
    case 'roundRect':
    case 'flowChartAlternateProcess':
    case 'wedgeRoundRectCallout':
    case 'round2SameRect':
    case 'round1Rect':
    case 'snipRoundRect':
      return fill(roundRect(ss * a('adj', 16667)))
    case 'flowChartTerminator':
      return fill(roundRect(ss / 2))
    case 'ellipse':
    case 'flowChartConnector':
    case 'cloud':
    case 'wedgeEllipseCallout':
    case 'cloudCallout':
    case 'donut':
    case 'heart':
      return fill(ellipse)
    case 'triangle':
    case 'flowChartExtract':
      return fill((p) => poly(p, [[w * a('adj', 50000), 0], [w, h], [0, h]]))
    case 'rtTriangle':
      return fill((p) => poly(p, [[0, 0], [w, h], [0, h]]))
    case 'diamond':
    case 'flowChartDecision':
      return fill((p) => poly(p, [[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]]))
    case 'parallelogram':
    case 'flowChartInputOutput': {
      const x = Math.min(w, ss * a('adj', 25000))
      return fill((p) => poly(p, [[x, 0], [w, 0], [w - x, h], [0, h]]))
    }
    case 'trapezoid': {
      const x = Math.min(w / 2, ss * a('adj', 25000))
      return fill((p) => poly(p, [[x, 0], [w - x, 0], [w, h], [0, h]]))
    }
    case 'pentagon':
      return fill((p) => poly(p, [[w / 2, 0], [w, h * 0.38], [w * 0.82, h], [w * 0.18, h], [0, h * 0.38]]))
    case 'hexagon': {
      const x = Math.min(w / 2, ss * a('adj', 25000))
      return fill((p) => poly(p, [[x, 0], [w - x, 0], [w, h / 2], [w - x, h], [x, h], [0, h / 2]]))
    }
    case 'octagon': {
      const c = ss * a('adj', 29289)
      return fill((p) => poly(p, [[c, 0], [w - c, 0], [w, c], [w, h - c], [w - c, h], [c, h], [0, h - c], [0, c]]))
    }
    case 'homePlate': {
      const x = Math.min(w, ss * a('adj', 50000))
      return fill((p) => poly(p, [[0, 0], [w - x, 0], [w, h / 2], [w - x, h], [0, h]]))
    }
    case 'chevron': {
      const x = Math.min(w, ss * a('adj', 50000))
      return fill((p) => poly(p, [[0, 0], [w - x, 0], [w, h / 2], [w - x, h], [0, h], [x, h / 2]]))
    }
    case 'plus':
    case 'mathPlus': {
      const t = ss * a('adj', 25000)
      return fill((p) => poly(p, [[t, 0], [w - t, 0], [w - t, t], [w, t], [w, h - t], [w - t, h - t], [w - t, h], [t, h], [t, h - t], [0, h - t], [0, t], [t, t]]))
    }
    case 'star5':
    case 'star4':
    case 'star6':
    case 'star8':
    case 'irregularSeal1':
    case 'irregularSeal2': {
      const n = name === 'star4' ? 4 : name === 'star6' ? 6 : name === 'star8' ? 8 : 5
      const pts: Array<[number, number]> = []
      for (let i = 0; i < n * 2; i++) {
        const ang = -Math.PI / 2 + (i * Math.PI) / n
        const r = i % 2 ? 0.4 : 1
        pts.push([w / 2 + (w / 2) * r * Math.cos(ang), h / 2 + (h / 2) * r * Math.sin(ang)])
      }
      return fill((p) => poly(p, pts))
    }
    case 'rightArrow':
    case 'notchedRightArrow':
    case 'stripedRightArrow':
      return fill(arrowR)
    case 'leftArrow':
      return fill(arrowL)
    case 'upArrow':
      return fill(arrowU)
    case 'downArrow':
      return fill(arrowD)
    case 'leftRightArrow': {
      const head = Math.min(w / 2, ss * a('adj2', 50000))
      const shaft = (h * a('adj1', 50000)) / 2
      return fill((p) =>
        poly(p, [[0, h / 2], [head, 0], [head, h / 2 - shaft], [w - head, h / 2 - shaft], [w - head, 0], [w, h / 2], [w - head, h], [w - head, h / 2 + shaft], [head, h / 2 + shaft], [head, h]]),
      )
    }
    case 'upDownArrow': {
      const head = Math.min(h / 2, ss * a('adj2', 50000))
      const shaft = (w * a('adj1', 50000)) / 2
      return fill((p) =>
        poly(p, [[w / 2, 0], [w, head], [w / 2 + shaft, head], [w / 2 + shaft, h - head], [w, h - head], [w / 2, h], [0, h - head], [w / 2 - shaft, h - head], [w / 2 - shaft, head], [0, head]]),
      )
    }
    case 'flowChartDocument':
      return fill((p) => {
        p.moveTo(0, 0)
        p.lineTo(w, 0)
        p.lineTo(w, h * 0.83)
        p.bezierCurveTo(w * 0.75, h * 0.7, w * 0.25, h * 1.05, 0, h * 0.9)
        p.closePath()
      })
    case 'can':
    case 'flowChartMagneticDisk':
      return fill((p) => {
        const ry = Math.min(h / 4, ss * a('adj', 25000) / 2)
        p.moveTo(0, ry)
        p.ellipse(w / 2, ry, w / 2, ry, 0, Math.PI, 0)
        p.lineTo(w, h - ry)
        p.ellipse(w / 2, h - ry, w / 2, ry, 0, 0, Math.PI)
        p.closePath()
      })
    case 'frame':
      return fill(rect)
    case 'line':
    case 'straightConnector1':
      return { fillable: false, draw: (p) => (p.moveTo(0, 0), p.lineTo(w, h)) }
    case 'bentConnector2':
      return { fillable: false, draw: (p) => (p.moveTo(0, 0), p.lineTo(w, 0), p.lineTo(w, h)) }
    case 'bentConnector3':
    case 'bentConnector4': {
      const x = w * a('adj1', 50000)
      return { fillable: false, draw: (p) => (p.moveTo(0, 0), p.lineTo(x, 0), p.lineTo(x, h), p.lineTo(w, h)) }
    }
    case 'curvedConnector2':
    case 'curvedConnector3':
    case 'curvedConnector4':
      return { fillable: false, draw: (p) => (p.moveTo(0, 0), p.bezierCurveTo(w / 2, 0, w / 2, h, w, h)) }
    case 'leftBracket':
    case 'leftBrace':
      return { fillable: false, draw: (p) => (p.moveTo(w, 0), p.quadraticCurveTo(0, 0, 0, h / 2), p.quadraticCurveTo(0, h, w, h)) }
    case 'rightBracket':
    case 'rightBrace':
      return { fillable: false, draw: (p) => (p.moveTo(0, 0), p.quadraticCurveTo(w, 0, w, h / 2), p.quadraticCurveTo(w, h, 0, h)) }
    default:
      return LINES.has(name) ? { fillable: false, draw: (p) => (p.moveTo(0, 0), p.lineTo(w, h)) } : fill(rect)
  }
}

/** <a:custGeom>: each <a:path> scaled from its own w/h to the shape's box. */
export function customGeometry(custGeom: Element, w: number, h: number): Geometry {
  const paths = kids(kid(custGeom, 'pathLst'), 'path')
  let fillable = false
  for (const pth of paths) if (attr(pth, 'fill') !== 'none') fillable = true
  return {
    fillable,
    draw(p) {
      for (const pth of paths) {
        const pw = num(attr(pth, 'w'), w) || w
        const ph = num(attr(pth, 'h'), h) || h
        const sx = pw ? w / pw : 1
        const sy = ph ? h / ph : 1
        const val = (v: string | null, axis: 'x' | 'y') => {
          const n = Number(v)
          if (Number.isFinite(n)) return n
          const size = axis === 'x' ? pw : ph
          switch (v) {
            case 'r':
            case 'w':
            case 'b':
            case 'h':
              return size
            case 'hc':
            case 'vc':
            case 'wd2':
            case 'hd2':
              return size / 2
            default:
              return 0
          }
        }
        const pt = (el: Element | null): [number, number] => [val(attr(el, 'x'), 'x') * sx, val(attr(el, 'y'), 'y') * sy]
        let cx = 0
        let cy = 0
        for (const cmd of pth.children) {
          const pts = kids(cmd, 'pt')
          switch (cmd.localName) {
            case 'moveTo':
              ;[cx, cy] = pt(pts[0])
              p.moveTo(cx, cy)
              break
            case 'lnTo':
              ;[cx, cy] = pt(pts[0])
              p.lineTo(cx, cy)
              break
            case 'cubicBezTo': {
              const [a1, a2] = pt(pts[0])
              const [b1, b2] = pt(pts[1])
              ;[cx, cy] = pt(pts[2])
              p.bezierCurveTo(a1, a2, b1, b2, cx, cy)
              break
            }
            case 'quadBezTo': {
              const [a1, a2] = pt(pts[0])
              ;[cx, cy] = pt(pts[1])
              p.quadraticCurveTo(a1, a2, cx, cy)
              break
            }
            case 'arcTo': {
              const wR = val(attr(cmd, 'wR'), 'x') * sx
              const hR = val(attr(cmd, 'hR'), 'y') * sy
              const st = ((num(attr(cmd, 'stAng')) / 60000) * Math.PI) / 180
              const sw = ((num(attr(cmd, 'swAng')) / 60000) * Math.PI) / 180
              const ox = cx - wR * Math.cos(st)
              const oy = cy - hR * Math.sin(st)
              p.ellipse(ox, oy, wR, hR, 0, st, st + sw, sw < 0)
              cx = ox + wR * Math.cos(st + sw)
              cy = oy + hR * Math.sin(st + sw)
              break
            }
            case 'close':
              p.closePath()
              break
          }
        }
      }
    },
  }
}
