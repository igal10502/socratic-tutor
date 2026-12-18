// Draw a chart part (c:chartSpace) from its cached values: column/bar, line, area,
// pie/doughnut and scatter, with title, axes and legend. Approximate but faithful
// enough to read the data off it.
import { css, readColor, type ColorContext, type Rgba } from './color.ts'
import { attr, find, kid, kids, num } from './xml.ts'

interface Series {
  name: string
  cats: string[]
  vals: number[]
  color: Rgba
}

const ACCENTS = ['accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6']

function cache(el: Element | null): string[] {
  const c = el ? (find(el, 'strCache') ?? find(el, 'numCache')) : null
  if (!c) return []
  const pts = kids(c, 'pt')
  const count = num(attr(kid(c, 'ptCount'), 'val'), pts.length)
  const out = new Array<string>(count).fill('')
  for (const p of pts) out[num(attr(p, 'idx'))] = kid(p, 'v')?.textContent ?? ''
  return out
}

function richText(el: Element | null): string {
  if (!el) return ''
  return [...el.getElementsByTagNameNS('*', 't')].map((t) => t.textContent ?? '').join('')
}

export function drawChart(ctx: CanvasRenderingContext2D, chartDoc: Document, x: number, y: number, w: number, h: number, colors: ColorContext, family: string): void {
  const chart = find(chartDoc, 'chart')
  const plot = find(chart, 'plotArea')
  if (!chart || !plot) return
  const kinds = ['barChart', 'bar3DChart', 'lineChart', 'line3DChart', 'areaChart', 'pieChart', 'pie3DChart', 'doughnutChart', 'scatterChart']
  const group = [...plot.children].find((c) => kinds.includes(c.localName))
  if (!group) return
  const kind = group.localName
  const series: Series[] = kids(group, 'ser').map((s, i) => {
    const fill = find(kid(s, 'spPr'), 'solidFill')
    const accent = readColorByName(ACCENTS[i % 6], colors)
    return {
      name: cache(kid(s, 'tx'))[0] || `Series ${i + 1}`,
      cats: cache(kid(s, 'cat') ?? kid(s, 'xVal')),
      vals: cache(kid(s, 'val') ?? kid(s, 'yVal')).map((v) => Number(v) || 0),
      color: (fill && readColor(fill, colors)) ?? accent,
    }
  })
  if (!series.length) return

  ctx.save()
  ctx.font = `${Math.max(9, h * 0.045)}px ${family}`
  ctx.fillStyle = '#404040'
  ctx.textBaseline = 'middle'
  // Title: explicit text, or none when deleted / absent.
  const titleText = richText(kid(chart, 'title'))
  const autoDeleted = attr(kid(chart, 'autoTitleDeleted'), 'val') === '1'
  const title = titleText || (!autoDeleted && kid(chart, 'title') && series.length === 1 ? series[0].name : '')
  let top = y + h * 0.04
  if (title) {
    ctx.font = `bold ${Math.max(10, h * 0.06)}px ${family}`
    ctx.textAlign = 'center'
    ctx.fillText(title, x + w / 2, top + h * 0.04)
    top += h * 0.1
  }
  ctx.font = `${Math.max(9, h * 0.045)}px ${family}`
  const legendH = series.length > 1 || kind.startsWith('pie') || kind === 'doughnutChart' ? h * 0.1 : 0
  const bottom = y + h - legendH - h * 0.02

  if (kind.startsWith('pie') || kind === 'doughnutChart') {
    const s = series[0]
    const total = s.vals.reduce((a, b) => a + Math.max(0, b), 0) || 1
    const r = Math.min(w, bottom - top) / 2 - 4
    const cx = x + w / 2
    const cy = (top + bottom) / 2
    let a0 = -Math.PI / 2
    s.vals.forEach((v, i) => {
      const a1 = a0 + (Math.max(0, v) / total) * Math.PI * 2
      ctx.beginPath()
      ctx.moveTo(cx, cy)
      ctx.arc(cx, cy, r, a0, a1)
      ctx.closePath()
      ctx.fillStyle = css(readColorByName(ACCENTS[i % 6], colors))
      ctx.fill()
      ctx.strokeStyle = '#fff'
      ctx.stroke()
      a0 = a1
    })
    if (kind === 'doughnutChart') {
      ctx.beginPath()
      ctx.arc(cx, cy, r * 0.5, 0, Math.PI * 2)
      ctx.fillStyle = '#fff'
      ctx.fill()
    }
    drawLegend(ctx, s.cats.map((c, i) => ({ name: c, color: readColorByName(ACCENTS[i % 6], colors) })), x, y + h - legendH, w, legendH)
    ctx.restore()
    return
  }

  const horizontal = kind.startsWith('bar') && attr(kid(group, 'barDir'), 'val') === 'bar'
  const stacked = ['stacked', 'percentStacked'].includes(attr(kid(group, 'grouping'), 'val') ?? '')
  const cats = series[0].cats.length ? series[0].cats : series[0].vals.map((_, i) => String(i + 1))
  const sums = cats.map((_, i) => series.reduce((a, s) => a + Math.max(0, s.vals[i] ?? 0), 0))
  const maxV = Math.max(1e-9, ...(stacked ? sums : series.flatMap((s) => s.vals)))
  const minV = Math.min(0, ...series.flatMap((s) => s.vals))
  const step = niceStep((maxV - minV) / 5)
  const hi = Math.ceil(maxV / step) * step
  const lo = Math.floor(minV / step) * step
  const labelW = ctx.measureText(String(hi)).width + 8
  const px0 = x + (horizontal ? Math.max(labelW, w * 0.18) : labelW)
  const px1 = x + w - 6
  const py0 = top
  const py1 = bottom - h * 0.07
  const scaleV = (v: number) => (v - lo) / (hi - lo || 1)

  // Grid and value axis.
  ctx.strokeStyle = '#d9d9d9'
  ctx.lineWidth = 1
  ctx.textAlign = horizontal ? 'center' : 'right'
  for (let v = lo; v <= hi + step / 2; v += step) {
    ctx.beginPath()
    if (horizontal) {
      const gx = px0 + scaleV(v) * (px1 - px0)
      ctx.moveTo(gx, py0)
      ctx.lineTo(gx, py1)
      ctx.stroke()
      ctx.fillText(fmt(v), gx, py1 + h * 0.035)
    } else {
      const gy = py1 - scaleV(v) * (py1 - py0)
      ctx.moveTo(px0, gy)
      ctx.lineTo(px1, gy)
      ctx.stroke()
      ctx.fillText(fmt(v), px0 - 4, gy)
    }
  }
  // Category labels.
  const n = cats.length
  const band = ((horizontal ? py1 - py0 : px1 - px0) || 1) / Math.max(1, n)
  ctx.textAlign = horizontal ? 'right' : 'center'
  cats.forEach((c, i) => {
    const mid = (horizontal ? py0 : px0) + band * (i + 0.5)
    if (horizontal) ctx.fillText(c, px0 - 4, mid)
    else ctx.fillText(c, mid, py1 + h * 0.035)
  })

  if (kind.startsWith('bar')) {
    const groups = stacked ? 1 : series.length
    const barW = (band * 0.7) / groups
    cats.forEach((_, i) => {
      let acc = 0
      series.forEach((s, j) => {
        const v = s.vals[i] ?? 0
        const from = stacked ? acc : 0
        const to = from + v
        acc = stacked ? to : acc
        ctx.fillStyle = css(s.color)
        const slot = (horizontal ? py0 : px0) + band * i + band * 0.15 + (stacked ? 0 : j * barW)
        if (horizontal) {
          const a = px0 + scaleV(Math.min(from, to)) * (px1 - px0)
          const b = px0 + scaleV(Math.max(from, to)) * (px1 - px0)
          ctx.fillRect(a, slot, b - a, barW)
        } else {
          const a = py1 - scaleV(Math.max(from, to)) * (py1 - py0)
          const b = py1 - scaleV(Math.min(from, to)) * (py1 - py0)
          ctx.fillRect(slot, a, barW, b - a)
        }
      })
    })
  } else {
    series.forEach((s) => {
      ctx.beginPath()
      s.vals.forEach((v, i) => {
        const px = px0 + band * (i + 0.5)
        const py = py1 - scaleV(v) * (py1 - py0)
        if (i) ctx.lineTo(px, py)
        else ctx.moveTo(px, py)
      })
      if (kind === 'areaChart') {
        ctx.lineTo(px0 + band * (s.vals.length - 0.5), py1)
        ctx.lineTo(px0 + band * 0.5, py1)
        ctx.closePath()
        ctx.fillStyle = css({ ...s.color, a: 0.6 })
        ctx.fill()
      } else {
        ctx.strokeStyle = css(s.color)
        ctx.lineWidth = Math.max(2, h * 0.008)
        ctx.stroke()
      }
    })
  }
  ctx.strokeStyle = '#a6a6a6'
  ctx.beginPath()
  ctx.moveTo(px0, py0)
  ctx.lineTo(px0, py1)
  ctx.lineTo(px1, py1)
  ctx.stroke()
  if (legendH) drawLegend(ctx, series.map((s) => ({ name: s.name, color: s.color })), x, y + h - legendH, w, legendH)
  ctx.restore()
}

function readColorByName(name: string, colors: ColorContext): Rgba {
  const hex = colors.scheme[colors.map[name] ?? name] ?? '4472C4'
  return { r: parseInt(hex.slice(0, 2), 16), g: parseInt(hex.slice(2, 4), 16), b: parseInt(hex.slice(4, 6), 16), a: 1 }
}

function drawLegend(ctx: CanvasRenderingContext2D, items: Array<{ name: string; color: Rgba }>, x: number, y: number, w: number, h: number) {
  const box = h * 0.35
  const widths = items.map((it) => box + 6 + ctx.measureText(it.name).width + 14)
  let cx = x + (w - widths.reduce((a, b) => a + b, 0)) / 2
  ctx.textAlign = 'left'
  items.forEach((it, i) => {
    ctx.fillStyle = css(it.color)
    ctx.fillRect(cx, y + h / 2 - box / 2, box, box)
    ctx.fillStyle = '#404040'
    ctx.fillText(it.name, cx + box + 6, y + h / 2)
    cx += widths[i]
  })
}

function niceStep(raw: number): number {
  const p = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1e-9))))
  const m = raw / p
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p
}

const fmt = (v: number) => (Math.abs(v) >= 1000 ? v.toLocaleString() : String(Math.round(v * 100) / 100))
