// Dev-only: generate small PowerPoint and Word files in code, so conversions can be
// tried under `npm run dev` without committing any Office files (SPEC.md 2.6).
// Not imported by the app; load it from the browser console:
//   const f = await import('/dev/officeFixtures.ts'); const file = await f.samplePptx()
import { AlignmentType, Document, HeadingLevel, Packer, PageBreak, Paragraph, Table, TableCell, TableRow, TextRun } from 'docx'
import JSZip from 'jszip'
import PptxGenJS from 'pptxgenjs'

function logoPng(): string {
  const c = document.createElement('canvas')
  c.width = 600
  c.height = 260
  const g = c.getContext('2d')!
  g.fillStyle = '#ffffff'
  g.fillRect(0, 0, 600, 260)
  g.fillStyle = '#333'
  g.font = 'bold 150px sans-serif'
  g.fillText('SCE', 20, 150)
  g.fillStyle = '#9bbb3b'
  g.fillRect(0, 200, 600, 60)
  return c.toDataURL('image/png').replace('data:', '')
}

/**
 * A deck like a typical college lecture: a layout with a big logo and a vertical
 * course-name label, used by every slide; slide 2 hides those graphics
 * (showMasterSp="0", as PowerPoint content slides often do).
 */
export async function sampleLecturePptx(): Promise<File> {
  const pptx = new PptxGenJS()
  pptx.layout = 'LAYOUT_16x9'
  pptx.defineSlideMaster({
    title: 'COLLEGE',
    background: { color: 'F4F4F4' },
    objects: [
      { image: { x: 0.6, y: 0.5, w: 3.4, h: 1.5, data: logoPng() } },
      { text: { text: 'Programming Languages', options: { x: -1.2, y: 1.6, w: 2.8, h: 0.3, rotate: 270, fontSize: 11, color: '555555' } } },
    ],
  })
  const s1 = pptx.addSlide({ masterName: 'COLLEGE' })
  s1.addText('Programming Languages', { x: 4.3, y: 2.4, w: 5.2, h: 0.9, fontSize: 30, bold: true })
  s1.addText('Lecture 1', { x: 4.3, y: 3.3, w: 5.2, h: 0.5, fontSize: 18, color: '666666' })
  const s2 = pptx.addSlide({ masterName: 'COLLEGE' })
  s2.addText([{ text: 'It is ' }, { text: 'similar', options: { bold: true } }, { text: ' and it is ' }, { text: 'different', options: { bold: true } }, { text: ' from NLs' }], { x: 0.6, y: 0.4, w: 9, h: 0.8, fontSize: 30 })
  s2.addText(
    [
      { text: 'Natural Language', options: { color: 'C00000', bold: true, breakLine: true } },
      { text: 'Has grammar unit (sentence)', options: { breakLine: true } },
      { text: 'GU has structure (specified by language grammar)', options: { breakLine: true } },
      { text: 'People are smart (?!)', options: { color: 'FF0000', bullet: { code: '2714' }, indentLevel: 1 } },
    ],
    { x: 0.6, y: 1.5, w: 4.3, h: 3, fontSize: 18, valign: 'top' },
  )
  s2.addText(
    [
      { text: 'Programming Language', options: { color: 'C00000', bold: true, breakLine: true } },
      { text: 'Has grammar unit (statement/expression)', options: { breakLine: true } },
      { text: 'Computers are stupid', options: { color: 'FF0000', bullet: { code: '2714' }, indentLevel: 1 } },
    ],
    { x: 5.1, y: 2.2, w: 4.4, h: 2.5, fontSize: 18, valign: 'top' },
  )
  const blob = (await pptx.write({ outputType: 'blob' })) as Blob
  // Hide the layout graphics on slide 2, as the real deck does.
  const zip = await JSZip.loadAsync(await blob.arrayBuffer())
  const xml = await zip.file('ppt/slides/slide2.xml')!.async('string')
  zip.file('ppt/slides/slide2.xml', xml.replace('<p:sld ', '<p:sld showMasterSp="0" '))
  return new File([await zip.generateAsync({ type: 'blob' })], 'Lecture 1 - Programming Languages.pptx', {
    type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  })
}

export async function samplePptx(): Promise<File> {
  const pptx = new PptxGenJS()
  pptx.layout = 'LAYOUT_16x9'
  const s1 = pptx.addSlide()
  s1.addText('Round Robin Scheduling', { x: 0.5, y: 0.3, w: 9, h: 0.9, fontSize: 32, bold: true })
  s1.addText(
    [
      { text: 'Each ready process runs for at most one quantum q.', options: { bullet: true } },
      { text: 'When the quantum ends it goes to the back of the queue.', options: { bullet: true } },
      { text: 'Waiting time grows with the number of processes.', options: { bullet: true } },
    ],
    { x: 0.5, y: 1.4, w: 5, h: 2.5, fontSize: 18 },
  )
  s1.addShape(pptx.ShapeType.rect, { x: 6, y: 1.5, w: 1.4, h: 0.8, fill: { color: 'DDEEFF' }, line: { color: '3355AA' } })
  s1.addText('CPU', { x: 6, y: 1.5, w: 1.4, h: 0.8, align: 'center', fontSize: 16 })
  s1.addShape(pptx.ShapeType.rightArrow, { x: 7.5, y: 1.7, w: 0.8, h: 0.4, fill: { color: '3355AA' } })
  s1.addShape(pptx.ShapeType.rect, { x: 8.3, y: 1.5, w: 1.4, h: 0.8, fill: { color: 'FFEEDD' }, line: { color: 'AA5533' } })
  s1.addText('Queue', { x: 8.3, y: 1.5, w: 1.4, h: 0.8, align: 'center', fontSize: 16 })

  const s2 = pptx.addSlide()
  s2.addText('Gantt chart and metrics', { x: 0.5, y: 0.3, w: 9, h: 0.9, fontSize: 32, bold: true })
  s2.addTable(
    [
      [{ text: 'Process' }, { text: 'Burst' }, { text: 'Wait' }],
      [{ text: 'P1' }, { text: '10' }, { text: '10' }],
      [{ text: 'P2' }, { text: '4' }, { text: '4' }],
      [{ text: 'P3' }, { text: '6' }, { text: '12' }],
    ],
    { x: 0.5, y: 1.4, w: 5, fontSize: 16, border: { type: 'solid', color: '888888', pt: 1 } },
  )
  s2.addChart(pptx.ChartType.bar, [{ name: 'Wait', labels: ['P1', 'P2', 'P3'], values: [10, 4, 12] }], { x: 6, y: 1.4, w: 3.5, h: 3 })

  const s3 = pptx.addSlide()
  s3.addText('תזמון תהליכים', { x: 0.5, y: 0.3, w: 9, h: 0.9, fontSize: 32, bold: true, rtlMode: true, align: 'right' })
  s3.addText('כל תהליך רץ לכל היותר קוונטום אחד, ואז חוזר לסוף התור.', { x: 0.5, y: 1.5, w: 9, h: 1, fontSize: 20, rtlMode: true, align: 'right' })

  const blob = (await pptx.write({ outputType: 'blob' })) as Blob
  return new File([blob], 'Lecture 6 - Round Robin.pptx', {
    type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  })
}

export async function sampleDocx(): Promise<File> {
  const para = (text: string) => new Paragraph({ children: [new TextRun({ text, size: 24 })], spacing: { after: 160 } })
  const filler = Array.from({ length: 14 }, (_, i) =>
    para(`Paragraph ${i + 1}: a deadlock needs mutual exclusion, hold and wait, no preemption and circular wait, all at once.`),
  )
  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({ text: 'Deadlocks', heading: HeadingLevel.HEADING_1 }),
          ...filler,
          new Paragraph({ children: [new PageBreak()] }),
          new Paragraph({ text: 'Resource allocation graph', heading: HeadingLevel.HEADING_1 }),
          para('A cycle in the graph is necessary for deadlock; with single-instance resources it is also sufficient.'),
          new Table({
            rows: [
              new TableRow({ children: [new TableCell({ children: [para('Condition')] }), new TableCell({ children: [para('Prevention')] })] }),
              new TableRow({ children: [new TableCell({ children: [para('Hold and wait')] }), new TableCell({ children: [para('Request all at once')] })] }),
              new TableRow({ children: [new TableCell({ children: [para('Circular wait')] }), new TableCell({ children: [para('Order the resources')] })] }),
            ],
          }),
          new Paragraph({ text: 'מניעת קיפאון', heading: HeadingLevel.HEADING_2, alignment: AlignmentType.RIGHT, bidirectional: true }),
          new Paragraph({ children: [new TextRun({ text: 'יש לשבור לפחות אחד מארבעת התנאים.', rightToLeft: true, size: 24 })], bidirectional: true }),
        ],
      },
    ],
  })
  const blob = await Packer.toBlob(doc)
  return new File([blob], 'Chapter 7 - Deadlocks.docx', {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  })
}

export function sampleMarkdown(): File {
  const md = [
    '# Paging',
    '',
    'Virtual memory maps **pages** to **frames**. The page table holds one entry per page.',
    '',
    '## Address translation',
    '',
    'For a page size of $2^{12}$, the offset is the low 12 bits.',
    '',
    '| Bits | Meaning |',
    '|---|---|',
    '| 31-12 | page number |',
    '| 11-0 | offset |',
    '',
    ...Array.from({ length: 60 }, (_, i) => `Line ${i + 1}: a TLB caches recent translations so most lookups skip the page table.\n`),
  ].join('\n')
  return new File([md], 'paging-notes.md', { type: 'text/markdown' })
}
