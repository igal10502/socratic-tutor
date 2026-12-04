import { describe, expect, it, vi } from 'vitest'
import { createDevPlatform } from '../platform/devPlatform.ts'
import { memoryKV } from '../platform/kv.ts'
import type { CapabilityName } from '../platform/types.ts'
import { explainCall, visionCall, type CourseContext, type PageContext } from './calls.ts'
import { createTutor } from './client.ts'

const course: CourseContext = { name: 'OS', mode: 'course', teachingLanguage: 'auto' }
const page: PageContext = { docName: 'a.pdf', page: 1, pageCount: 1, text: 't' }
const dev = (unavailable: CapabilityName[] = []) =>
  createDevPlatform({ storeKV: memoryKV(), fileKV: memoryKV(), latencyMs: 0, chunkMs: 0, unavailable })
const jpeg = new Blob(['x'], { type: 'image/jpeg' })

describe('tutor client', () => {
  it('counts calls and streams the whole text so far (A-01)', async () => {
    const t = createTutor(await dev())
    const seen: string[] = []
    const r = await t.run(explainCall(course, page, { kind: 'page' }, { withImages: true }), { images: [jpeg], onText: (s) => seen.push(s) })
    expect(r.text).toContain('Round-robin')
    expect(seen.at(-1)).toBe(r.text)
    await t.runJson(visionCall(course, page), { images: [jpeg] })
    expect(t.state().calls).toBe(2)
  })

  it('hides the tutor for the view after a hide code, and stops calling', async () => {
    const p = await dev()
    const t = createTutor(p)
    p.dev.failNext('not_granted')
    await expect(t.run(explainCall(course, page, { kind: 'page' }, { withImages: false }))).rejects.toMatchObject({ code: 'not_granted' })
    expect(t.state().hidden).toMatch(/permission/)
    await expect(t.run(explainCall(course, page, { kind: 'page' }, { withImages: false }))).rejects.toMatchObject({ code: 'unavailable' })
    expect(t.state().calls).toBe(1)
  })

  it('switches to text-only after images_unavailable and stops attaching images', async () => {
    const p = await dev()
    const t = createTutor(p)
    p.dev.failNext('images_unavailable')
    await expect(t.runJson(visionCall(course, page), { images: [jpeg] })).rejects.toMatchObject({ code: 'images_unavailable' })
    expect(t.canSendImages()).toBe(false)
    // The dev mock rejects images when its images capability is off; here they must simply not be sent.
    await expect(t.run(explainCall(course, page, { kind: 'page' }, { withImages: true }), { images: [jpeg] })).resolves.toBeTruthy()
  })

  it('starts hidden or text-only when the platform says so', async () => {
    expect(createTutor(await dev(['sample'])).state().hidden).toMatch(/isn't available/)
    const t = createTutor(await dev(['images']))
    expect(t.state()).toMatchObject({ hidden: null })
    expect(t.canSendImages()).toBe(false)
  })

  it('keeps other errors on the call, without hiding anything', async () => {
    const p = await dev()
    const t = createTutor(p)
    p.dev.failNext('rate_limited', { reason: 'usage_limit' })
    await expect(t.run(explainCall(course, page, { kind: 'page' }, { withImages: false }))).rejects.toMatchObject({ reason: 'usage_limit' })
    expect(t.state()).toMatchObject({ hidden: null, textOnly: null })
  })

  it('asks for low effort in Fast mode, never for Go deeper, and remembers the choice', async () => {
    const p = await dev()
    const t = createTutor(p)
    const ask = vi.spyOn(p, 'ask').mockResolvedValue({ text: 'ok', truncated: false })
    expect(t.state().speed).toBe('fast')
    await t.run(explainCall(course, page, { kind: 'page' }, { withImages: false }))
    expect(ask.mock.calls[0][1]).toMatchObject({ effort: 'low', tier: 'default' })
    await t.run(explainCall(course, page, { kind: 'page' }, { withImages: false, deeper: true }))
    expect(ask.mock.calls[1][1]).not.toHaveProperty('effort')
    t.setSpeed('thorough')
    await t.run(explainCall(course, page, { kind: 'page' }, { withImages: false }))
    expect(ask.mock.calls[2][1]).not.toHaveProperty('effort')
    expect(createTutor(p).state().speed).toBe('thorough')
    t.setSpeed('fast')
  })
})
