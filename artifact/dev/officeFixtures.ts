// Dev-only: generate small PowerPoint and Word files in code, so conversions can be
// tried under `npm run dev` without committing any Office files (SPEC.md 2.6).
// Not imported by the app; load it from the browser console:
//   const f = await import('/dev/officeFixtures.ts'); const file = await f.samplePptx()
import { AlignmentType, Document, HeadingLevel, Packer, PageBreak, Paragraph, Table, TableCell, TableRow, TextRun } from 'docx'
import PptxGenJS from 'pptxgenjs'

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
