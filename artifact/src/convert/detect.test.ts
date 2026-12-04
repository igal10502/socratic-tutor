import { describe, expect, it } from 'vitest'
import { cutPoints } from './capture.ts'
import { detectFile } from './detect.ts'

const bytes = (...b: number[]) => new Uint8Array(b)
const text = (s: string) => new TextEncoder().encode(s)
const ZIP = bytes(0x50, 0x4b, 0x03, 0x04, 0x14, 0x00)

describe('detectFile', () => {
  it('recognises each supported kind by content, not only by name', () => {
    expect(detectFile('a.pdf', text('%PDF-1.7\n'))).toEqual({ ok: true, kind: 'pdf' })
    expect(detectFile('renamed.bin', text('%PDF-1.4'))).toEqual({ ok: true, kind: 'pdf' })
    expect(detectFile('deck.PPTX', ZIP)).toEqual({ ok: true, kind: 'pptx' })
    expect(detectFile('notes.docx', ZIP)).toEqual({ ok: true, kind: 'docx' })
    expect(detectFile('x.png', bytes(0x89, 0x50, 0x4e, 0x47, 0x0d))).toEqual({ ok: true, kind: 'image', mime: 'image/png' })
    expect(detectFile('photo.jpg', bytes(0xff, 0xd8, 0xff, 0xe0))).toEqual({ ok: true, kind: 'image', mime: 'image/jpeg' })
    expect(detectFile('a.webp', text('RIFF\x00\x00\x00\x00WEBPVP8 '))).toMatchObject({ ok: true, kind: 'image', mime: 'image/webp' })
    expect(detectFile('a.gif', text('GIF89a'))).toMatchObject({ ok: true, kind: 'image' })
    expect(detectFile('notes.txt', text('hello שלום'))).toEqual({ ok: true, kind: 'text' })
    expect(detectFile('README.md', text('# Title'))).toEqual({ ok: true, kind: 'markdown' })
  })

  it('explains what to do with files it can’t read', () => {
    expect(detectFile('old.ppt', bytes(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1))).toMatchObject({ ok: false, reason: expect.stringMatching(/save as \.pptx/) })
    expect(detectFile('fake.pptx', text('not a zip'))).toMatchObject({ ok: false, reason: expect.stringMatching(/damaged/) })
    expect(detectFile('sheet.xlsx', ZIP)).toMatchObject({ ok: false, reason: expect.stringMatching(/Export it as PDF/) })
    expect(detectFile('binary.txt', bytes(0x00, 0x01, 0x02))).toMatchObject({ ok: false, reason: expect.stringMatching(/UTF-8/) })
    expect(detectFile('movie.mp4', bytes(0, 0, 0, 0x18))).toMatchObject({ ok: false, reason: expect.stringMatching(/isn’t supported/) })
  })
})

describe('cutPoints', () => {
  const line = (y: number) => ({ y, h: 20 })

  it('cuts above a line instead of through it', () => {
    // Page height 100: a line spans 90-110, so the first cut moves up to 90; the next
    // limit (190) falls between lines, so it stays.
    expect(cutPoints(250, 100, [line(10), line(50), line(90), line(130), line(170), line(210)])).toEqual([90, 190])
  })

  it('never moves a cut up by more than a quarter page', () => {
    expect(cutPoints(250, 100, [{ y: 5, h: 200 }])).toEqual([100, 200])
  })

  it('needs no cut when the content fits one page', () => {
    expect(cutPoints(101, 100, [])).toEqual([])
  })
})
