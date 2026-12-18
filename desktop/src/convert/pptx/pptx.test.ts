import { describe, expect, it } from 'vitest'
import { applyModifiers, colorMap, css, hexToRgba, readColor, themeScheme, type ColorContext } from './color.ts'
import { adjustValues, customGeometry, evalFormula, evalGuides, presetGeometry, type PathSink } from './geometry.ts'
import { layoutParagraph, layoutText, type BodyBox, type Paragraph } from './layout.ts'
import { parseRels, resolveTarget, type Part } from './package.ts'
import { findPlaceholder, groupMap, placeholderOf, themeFonts } from './render.ts'
import { autoNumber, PT_TO_PX, resolvePara, type ParaStyle, type RunStyle, type StyleContext } from './styles.ts'
import { parseXml } from './xml.ts'

const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
const el = (xml: string) => parseXml(xml.replace(/^<(\w+:\w+)/, `<$1 ${NS}`)).documentElement

const ctx: ColorContext = { scheme: { dk1: '000000', lt1: 'FFFFFF', accent1: '4472C4', tx2: '44546A' }, map: { tx1: 'dk1', bg1: 'lt1', accent1: 'accent1' } }

describe('colors', () => {
  it('resolves scheme colors through the color map, with modifiers', () => {
    expect(css(readColor(el('<a:solidFill><a:schemeClr val="tx1"/></a:solidFill>'), ctx)!)).toBe('rgba(0,0,0,1)')
    expect(css(readColor(el('<a:solidFill><a:srgbClr val="FF0000"><a:alpha val="50000"/></a:srgbClr></a:solidFill>'), ctx)!)).toBe('rgba(255,0,0,0.5)')
    // accent1 at 60% luminance + 40% offset = a light tint.
    const light = readColor(el('<a:solidFill><a:schemeClr val="accent1"><a:lumMod val="60000"/><a:lumOff val="40000"/></a:schemeClr></a:solidFill>'), ctx)!
    expect(light.r).toBeGreaterThan(130)
    expect(light.b).toBeGreaterThan(200)
    expect(css(applyModifiers(hexToRgba('808080'), el('<a:x><a:shade val="50000"/></a:x>')))).toBe('rgba(64,64,64,1)')
  })

  it('reads the theme scheme and the master map with overrides', () => {
    const theme = parseXml(`<a:theme ${NS}><a:themeElements><a:clrScheme name="x"><a:dk1><a:sysClr val="windowText" lastClr="111111"/></a:dk1><a:accent1><a:srgbClr val="00AA00"/></a:accent1></a:clrScheme></a:themeElements></a:theme>`)
    expect(themeScheme(theme)).toMatchObject({ dk1: '111111', accent1: '00AA00', lt1: 'FFFFFF' })
    const map = colorMap(el('<p:clrMap bg1="dk1" tx1="lt1"/>'), el('<a:overrideClrMapping bg1="lt1"/>'))
    expect(map).toMatchObject({ bg1: 'lt1', tx1: 'lt1', accent1: 'accent1' })
  })
})

describe('package paths', () => {
  it('resolves relationship targets relative to the part', () => {
    expect(resolveTarget('ppt/slides/slide1.xml', '../slideLayouts/slideLayout2.xml')).toBe('ppt/slideLayouts/slideLayout2.xml')
    expect(resolveTarget('ppt/slides/slide1.xml', '../media/image1.png')).toBe('ppt/media/image1.png')
    expect(resolveTarget('ppt/presentation.xml', 'slides/slide3.xml')).toBe('ppt/slides/slide3.xml')
    expect(resolveTarget('ppt/slides/slide1.xml', '/ppt/media/x.png')).toBe('ppt/media/x.png')
    const rels = parseRels(
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://x/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="http://x/hyperlink" Target="https://e.org" TargetMode="External"/></Relationships>',
      'ppt/slides/slide1.xml',
    )
    expect(rels.get('rId1')).toEqual({ type: 'slideLayout', target: 'ppt/slideLayouts/slideLayout1.xml', external: false })
    expect(rels.get('rId2')).toMatchObject({ external: true, target: 'https://e.org' })
  })
})

describe('placeholders', () => {
  const part = (xml: string): Part => ({ path: 'x', doc: parseXml(xml.replace('<p:sldLayout', `<p:sldLayout ${NS}`)), rels: new Map() })
  const layout = part(`<p:sldLayout><p:cSld><p:spTree>
    <p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr></p:sp>
    <p:sp><p:nvSpPr><p:cNvPr id="3" name="Content"/><p:cNvSpPr/><p:nvPr><p:ph idx="1"/></p:nvPr></p:nvSpPr></p:sp>
    <p:sp><p:nvSpPr><p:cNvPr id="4" name="Logo"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr></p:sp>
  </p:spTree></p:cSld></p:sldLayout>`)

  it('matches by idx on layouts, by type otherwise; ctrTitle and subTitle map onto the master', () => {
    const name = (e: Element | null) => e?.getElementsByTagNameNS('*', 'cNvPr')[0].getAttribute('name')
    expect(name(findPlaceholder(layout, { type: 'body', idx: '1' }, false))).toBe('Content')
    expect(name(findPlaceholder(layout, { type: 'title', idx: null }, false))).toBe('Title')
    expect(name(findPlaceholder(layout, { type: 'ctrTitle', idx: null }, true))).toBe('Title')
    expect(name(findPlaceholder(layout, { type: 'subTitle', idx: null }, true))).toBe('Content')
    expect(findPlaceholder(layout, { type: 'pic', idx: '9' }, false)).toBeNull()
  })

  it('reads placeholder info from any shape kind', () => {
    expect(placeholderOf(el('<p:pic><p:nvPicPr><p:nvPr><p:ph type="pic" idx="2"/></p:nvPr></p:nvPicPr></p:pic>'))).toEqual({ type: 'pic', idx: '2' })
    expect(placeholderOf(el('<p:sp><p:nvSpPr><p:nvPr/></p:nvSpPr></p:sp>'))).toBeNull()
  })

  it('maps group children into the group box without scaling anything else', () => {
    // As in Lesson01 slide 15: a group 4800600 x 2667000 EMU whose children use
    // units of 3024 x 1680 (about 1600x smaller).
    const E = 9525
    const g = { x: 5105400 / E, y: 838200 / E, w: 4800600 / E, h: 2667000 / E, rot: 0, flipH: false, flipV: false }
    const map = groupMap(g, 2304 / E, 528 / E, 4800600 / 3024, 2667000 / 1680)
    const box = map({ x: 3360 / E, y: 1152 / E, w: 1008 / E, h: 480 / E, rot: 0, flipH: false, flipV: false })
    // "Programs": 1008 units wide → 168 px, placed inside the group, not 1600x enlarged.
    expect(Math.round(box.w)).toBe(168)
    expect(Math.round(box.h)).toBe(80)
    expect(Math.round(box.x)).toBe(712)
    expect(Math.round(box.y)).toBe(192)
  })

  it('reads theme fonts', () => {
    const theme = parseXml(`<a:theme ${NS}><a:themeElements><a:fontScheme name="f"><a:majorFont><a:latin typeface="Segoe UI Light"/><a:cs typeface="Arial"/></a:majorFont><a:minorFont><a:latin typeface="Segoe UI"/><a:cs typeface=""/></a:minorFont></a:fontScheme></a:themeElements></a:theme>`)
    expect(themeFonts(theme)).toEqual({ majorLatin: 'Segoe UI Light', minorLatin: 'Segoe UI', majorCs: 'Arial', minorCs: '' })
  })
})

describe('text styles', () => {
  const sctx: StyleContext = { colors: ctx, fonts: { majorLatin: 'Calibri Light', minorLatin: 'Calibri', majorCs: 'Arial', minorCs: 'Arial' } }
  const master = el(`<p:bodyStyle><a:lvl1pPr marL="228600" indent="-228600"><a:buFont typeface="Arial"/><a:buChar char="•"/><a:defRPr sz="2800"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill></a:defRPr></a:lvl1pPr><a:lvl2pPr marL="685800"><a:buChar char="–"/><a:defRPr sz="2400"/></a:lvl2pPr></p:bodyStyle>`)

  it('inherits size, color and bullets from the master, overridden by the placeholder and paragraph', () => {
    const layoutLst = el('<a:lstStyle><a:lvl1pPr><a:defRPr sz="2000"/></a:lvl1pPr></a:lstStyle>')
    const r = resolvePara([null, master, layoutLst], 0, null, sctx, null)
    expect(r.base.sizePx).toBeCloseTo(20 * PT_TO_PX)
    expect(r.style.marL).toBeCloseTo(228600 / 9525)
    expect(r.style.indent).toBeCloseTo(-228600 / 9525)
    expect(r.style.bullet).toMatchObject({ kind: 'char', char: '•', family: 'Arial' })
    const lvl2 = resolvePara([null, master], 1, null, sctx, null)
    expect(lvl2.style.bullet).toMatchObject({ char: '–' })
    expect(lvl2.base.sizePx).toBeCloseTo(24 * PT_TO_PX)
    const none = resolvePara([null, master], 0, el('<a:pPr algn="ctr" rtl="1"><a:buNone/></a:pPr>'), sctx, null)
    expect(none.style).toMatchObject({ bullet: null, align: 'ctr', rtl: true })
  })

  it('lets the shape style font color beat the master text style but not the placeholder lists', () => {
    const red = { r: 255, g: 0, b: 0, a: 1 }
    expect(resolvePara([null, master], 0, null, sctx, red).base.color).toEqual(red)
    const blueLst = el('<a:lstStyle><a:lvl1pPr><a:defRPr><a:solidFill><a:srgbClr val="0000FF"/></a:solidFill></a:defRPr></a:lvl1pPr></a:lstStyle>')
    expect(resolvePara([null, master, blueLst], 0, null, sctx, red).base.color).toMatchObject({ r: 0, g: 0, b: 255 })
  })

  it('numbers automatic bullets', () => {
    expect([1, 2, 3].map((n) => autoNumber('arabicPeriod', n))).toEqual(['1.', '2.', '3.'])
    expect(autoNumber('alphaLcParenR', 28)).toBe('ab)')
    expect(autoNumber('romanUcPeriod', 14)).toBe('XIV.')
    expect(autoNumber('arabicParenBoth', 2)).toBe('(2)')
  })
})

describe('text layout', () => {
  const style = (sizePx = 10): RunStyle => ({ sizePx, bold: false, italic: false, underline: false, strike: false, color: { r: 0, g: 0, b: 0, a: 1 }, family: 'x', baseline: 0 })
  const para = (text: string, over: Partial<ParaStyle> = {}, bullet: string | null = null): Paragraph => ({
    style: { align: 'l', rtl: false, marL: 0, indent: 0, lnPct: 1, lnPx: null, spcBefPct: 0, spcBefPx: 0, spcAftPct: 0, spcAftPx: 0, bullet: null, level: 0, ...over },
    runs: [{ text, style: style() }],
    endSizePx: 10,
    bulletText: bullet,
    bulletStyle: bullet ? style() : null,
  })
  // 1 px per character, so widths are easy to check.
  const measure = (t: string) => t.length

  it('wraps at spaces and drops the trailing space', () => {
    const { lines } = layoutParagraph(para('aaa bbb ccc'), 7, measure)
    expect(lines.map((l) => l.segments.map((s) => s.text).join(''))).toEqual(['aaa bbb', 'ccc'])
    expect(lines[1].y).toBeCloseTo(12)
  })

  it('breaks a word longer than the line', () => {
    const { lines } = layoutParagraph(para('abcdefghij'), 4, measure)
    expect(lines.map((l) => l.segments.map((s) => s.text).join(''))).toEqual(['abcd', 'efgh', 'ij'])
  })

  it('places a hanging bullet at marL + indent and the text at marL', () => {
    const { lines } = layoutParagraph(para('xx', { marL: 10, indent: -8 }, '•'), 100, measure)
    expect(lines[0].bullet?.x).toBe(2)
    expect(lines[0].segments[0].x).toBe(10)
  })

  it('aligns centre and right, and mirrors right-to-left paragraphs', () => {
    expect(layoutParagraph(para('ab', { align: 'ctr' }), 10, measure).lines[0].segments[0].x).toBe(4)
    expect(layoutParagraph(para('ab', { align: 'r' }), 10, measure).lines[0].segments[0].x).toBe(8)
    // RTL with algn="r" ends up at the right edge.
    const rtl = layoutParagraph(para('ab', { align: 'r', rtl: true }), 10, measure).lines[0]
    expect(rtl.rtl).toBe(true)
    expect(rtl.segments[0].x).toBe(8)
  })

  it('anchors text and shrinks it when the box asks for autofit', () => {
    const box: BodyBox = { width: 20, height: 100, lIns: 0, tIns: 0, rIns: 0, bIns: 0, anchor: 'ctr', wrap: true, shrink: false, fontScale: 1, lnSpcReduction: 0 }
    const laid = layoutText([para('one'), para('two')], box, measure)
    expect(laid.height).toBeCloseTo(24)
    expect(laid.top).toBeCloseTo(38)
    const tight = layoutText([para('a b c d e f g h')], { ...box, width: 3, height: 30, anchor: 't', shrink: true }, (t, s) => t.length * (s.sizePx / 10))
    expect(tight.scale).toBeLessThan(1)
    expect(tight.height).toBeLessThanOrEqual(30)
  })
})

describe('geometry', () => {
  const rec = (): PathSink & { ops: string[] } => {
    const ops: string[] = []
    const r = (name: string) => (...a: Array<number | boolean | undefined>) => void ops.push(`${name} ${a.filter((n): n is number => typeof n === 'number').map((n) => Math.round(n)).join(',')}`)
    return { ops, moveTo: r('M'), lineTo: r('L'), bezierCurveTo: r('C'), quadraticCurveTo: r('Q'), ellipse: r('E'), closePath: () => void ops.push('Z') }
  }

  it('draws presets with their adjust values, and lines as unfillable', () => {
    const adj = adjustValues(el('<a:prstGeom prst="rightArrow"><a:avLst><a:gd name="adj1" fmla="val 40000"/></a:avLst></a:prstGeom>'))
    expect(adj).toEqual({ adj1: 40000 })
    const p = rec()
    presetGeometry('rightArrow', 100, 50, adj).draw(p)
    expect(p.ops[0]).toBe('M 0,15')
    expect(presetGeometry('straightConnector1', 10, 10).fillable).toBe(false)
    expect(presetGeometry('somethingNew', 10, 10).fillable).toBe(true)
  })

  it('evaluates guide formulas, in order, with built-in names', () => {
    const v = { w: 100, h: 50, adj: 25000, a: 10, b: -4 }
    expect(evalFormula('*/ w adj 100000', v)).toBe(25)
    expect(evalFormula('+- w 0 a', v)).toBe(90)
    expect(evalFormula('+/ a w 2', v)).toBe(55)
    expect(evalFormula('?: b a w', v)).toBe(100)
    expect(evalFormula('pin 0 adj 20000', v)).toBe(20000)
    expect(evalFormula('abs b', v)).toBe(4)
    expect(evalFormula('max a w', v)).toBe(100)
    expect(evalFormula('mod 3 4 0', v)).toBe(5)
    expect(Math.round(evalFormula('cos 10 5400000', v))).toBe(0)
    expect(Math.round(evalFormula('at2 0 10', v))).toBe(5400000)
    expect(evalFormula('val unknownName', v)).toBe(0)
    const g = evalGuides(
      el('<a:custGeom><a:avLst><a:gd name="adj" fmla="val 50000"/></a:avLst><a:gdLst><a:gd name="x1" fmla="*/ ss adj 100000"/><a:gd name="x2" fmla="+- r 0 x1"/></a:gdLst></a:custGeom>'),
      200,
      100,
    )
    expect([g.x1, g.x2, g.hc, g.wd4, g.cd4]).toEqual([50, 150, 100, 50, 5400000])
  })

  it('draws custom paths through guides, filling and stroking only the paths meant for it', () => {
    // A chevron defined with guides (as SmartArt writes them), plus an outline-only path.
    const geom = el(
      '<a:custGeom><a:avLst/><a:gdLst><a:gd name="x1" fmla="*/ w 3 4"/></a:gdLst><a:pathLst>' +
        '<a:path><a:moveTo><a:pt x="l" y="t"/></a:moveTo><a:lnTo><a:pt x="x1" y="t"/></a:lnTo><a:lnTo><a:pt x="r" y="vc"/></a:lnTo><a:lnTo><a:pt x="x1" y="b"/></a:lnTo><a:lnTo><a:pt x="l" y="b"/></a:lnTo><a:close/></a:path>' +
        '<a:path fill="none" w="10" h="10"><a:moveTo><a:pt x="0" y="5"/></a:moveTo><a:lnTo><a:pt x="10" y="5"/></a:lnTo></a:path>' +
        '</a:pathLst></a:custGeom>',
    )
    const g = customGeometry(geom, 200, 100)
    const fill = rec()
    g.draw(fill)
    expect(fill.ops).toEqual(['M 0,0', 'L 150,0', 'L 200,50', 'L 150,100', 'L 0,100', 'Z'])
    const stroke = rec()
    g.stroke!(stroke)
    expect(stroke.ops).toEqual(['M 0,0', 'L 150,0', 'L 200,50', 'L 150,100', 'L 0,100', 'Z', 'M 0,50', 'L 200,50'])
  })
})
