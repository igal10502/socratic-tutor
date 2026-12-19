import { describe, expect, it, vi } from 'vitest'
import { fakeRuntime } from '../test/fakeRuntime.ts'
import { createClaudePlatform } from './claudePlatform.ts'
import { createDevPlatform } from './devPlatform.ts'
import { actionFor, describeError, toPlatformError } from './errors.ts'
import { memoryKV } from './kv.ts'
import { guardedStore } from './store.ts'
import { withTimeout } from './timeout.ts'
import type { PlatformError, Store } from './types.ts'

const dev = (extra = {}) =>
  createDevPlatform({ storeKV: memoryKV(), fileKV: memoryKV(), latencyMs: 1, chunkMs: 0, ...extra })

const caught = async (p: Promise<unknown>): Promise<PlatformError> => {
  try {
    await p
  } catch (e) {
    return e as PlatformError
  }
  throw new Error('expected a rejection')
}

describe('devPlatform', () => {
  it('stores, lists by kind, and deletes', async () => {
    const p = await dev()
    await p.store.put('course_b', { name: 'B' })
    await p.store.put('course_a', { name: 'A' })
    await p.store.put('doc_x', { filename: 'x.pdf' })
    expect(await p.store.get('course_a')).toEqual({ name: 'A' })
    expect((await p.store.list('course')).map(([k]) => k)).toEqual(['course_a', 'course_b'])
    await p.store.delete('course_a')
    expect(await p.store.get('course_a')).toBeNull()
    expect(await p.store.list('doc')).toHaveLength(1)
  })

  it('rejects malformed keys', async () => {
    const p = await dev()
    expect((await caught(p.store.put('no-kind', {}))).code).toBe('invalid_argument')
    expect((await caught(p.store.put('course_a/b', {}))).code).toBe('invalid_argument')
  })

  it('streams the whole answer so far, then resolves with it', async () => {
    const p = await dev()
    const seen: string[] = []
    const r = await p.ask('hi', { onText: (t) => seen.push(t) })
    expect(seen.length).toBeGreaterThan(1)
    expect(seen.at(-1)).toBe(r.text)
    for (let i = 1; i < seen.length; i++) expect(seen[i].startsWith(seen[i - 1])).toBe(true)
  })

  it('answers askJson from fixtures', async () => {
    const p = await dev()
    const v = (await p.askJson('vision please', { fixture: 'vision' })) as { figures: unknown[] }
    expect(v.figures).toHaveLength(2)
  })

  it('forces one error, then recovers', async () => {
    const p = await dev()
    p.dev.failNext('rate_limited', { reason: 'usage_limit' })
    const err = await caught(p.ask('hi'))
    expect(err).toMatchObject({ code: 'rate_limited', reason: 'usage_limit' })
    await expect(p.ask('hi')).resolves.toMatchObject({ truncated: false })
    expect(p.dev.calls()).toBe(2)
  })

  it('cancels with the partial text', async () => {
    const p = await createDevPlatform({ storeKV: memoryKV(), fileKV: memoryKV(), latencyMs: 1, chunkMs: 5 })
    const ctl = new AbortController()
    const err = await caught(
      p.ask('hi', {
        signal: ctl.signal,
        onText: (t) => {
          if (t.length > 10) ctl.abort()
        },
      }),
    )
    expect(err.code).toBe('cancelled')
    expect(err.text && err.text.length).toBeGreaterThan(10)
  })

  it('rejects chats that do not start and end with a user turn', async () => {
    const p = await dev()
    const err = await caught(p.ask([{ role: 'assistant', content: 'x' }, { role: 'user', content: 'y' }]))
    expect(err.code).toBe('invalid_request')
  })

  it('reports capabilities switched off in dev settings', async () => {
    const p = await dev({ unavailable: ['sample', 'db'] })
    expect(p.capabilities.sample.available).toBe(false)
    expect(p.capabilities.images.available).toBe(false)
    expect(p.capabilities.db.reason).toMatch(/Saving/)
    expect((await caught(p.ask('hi'))).code).toBe('unavailable')
    expect((await caught(p.store.get('course_a'))).code).toBe('unavailable')
    expect(await p.limits()).toBeNull()
  })

  it('uploads, loads and deletes files; enforces 20 MB', async () => {
    const p = await dev()
    const f = await p.files.upload(new Blob([new Uint8Array([1, 2, 3])], { type: 'application/pdf' }))
    expect(new Uint8Array(await p.files.load(f.id))).toEqual(new Uint8Array([1, 2, 3]))
    await p.files.delete(f.id)
    expect((await caught(p.files.load(f.id))).code).toBe('file_unavailable')
    const big = { size: 21 * 1024 * 1024, type: 'application/pdf' } as Blob
    expect((await caught(p.files.upload(big))).code).toBe('too_large')
  })
})

describe('claudePlatform', () => {
  it('keeps every key under data/users/<uid> and strips the kind field on read', async () => {
    const rt = fakeRuntime({ uid: 'u_abc' })
    const p = await createClaudePlatform(rt)
    expect(p.kind).toBe('claude')
    expect(p.userId()).toBe('u_abc')
    await p.store.put('course_1', { name: 'OS' })
    expect(rt.docs.get('data/users/u_abc/course_1')).toEqual({ name: 'OS', _kind: 'course' })
    expect(await p.store.get('course_1')).toEqual({ name: 'OS' })
    await p.store.put('doc_1', { courseId: 'course_1' })
    expect(await p.store.list('course')).toEqual([['course_1', { name: 'OS' }]])
    await p.store.delete('course_1')
    expect(await p.store.get('course_1')).toBeNull()
  })

  it('shows unavailable states when capabilities resolve null, without the mock', async () => {
    const p = await createClaudePlatform(fakeRuntime({ nulls: ['sample', 'db', 'assets', 'user'] }))
    expect(p.kind).toBe('claude')
    for (const c of ['sample', 'images', 'db', 'assets', 'user'] as const) {
      expect(p.capabilities[c].available).toBe(false)
      expect(p.capabilities[c].reason).toBeTruthy()
    }
    expect((await caught(p.ask('hi'))).code).toBe('unavailable')
    expect((await caught(p.store.list('course'))).code).toBe('unavailable')
    expect((await caught(p.files.upload(new Blob(['x'])))).code).toBe('unavailable')
  })

  it('treats a missing user id as no store', async () => {
    const p = await createClaudePlatform(fakeRuntime({ uid: null }))
    expect(p.capabilities.db).toMatchObject({ available: false })
    expect(p.capabilities.db.reason).toMatch(/Sign in/)
  })

  it('reports images unavailable when limits() has no images', async () => {
    const p = await createClaudePlatform(fakeRuntime({ images: false }))
    expect(p.capabilities.sample.available).toBe(true)
    expect(p.capabilities.images.available).toBe(false)
    expect((await p.limits())?.images).toBeNull()
  })

  it('maps options onto sample and passes only what was set', async () => {
    const rt = fakeRuntime()
    const p = await createClaudePlatform(rt)
    const onText = vi.fn()
    const ctl = new AbortController()
    const img = new Blob(['x'], { type: 'image/jpeg' })
    await p.ask('hi', { onText, signal: ctl.signal, images: [img], tier: 'quick', cache: false, fixture: 'pong' })
    expect(onText).toHaveBeenCalledWith('hi')
    const o = rt.sampleCalls[0].options!
    expect(Object.keys(o).sort()).toEqual(['cache', 'images', 'modelTier', 'onText', 'signal'])
    expect(o).toMatchObject({ modelTier: 'quick', cache: false, images: [img] })
    await p.ask('plain')
    expect(rt.sampleCalls[1].options).toEqual({})
  })

  it('passes sample rejections through as PlatformErrors', async () => {
    const p = await createClaudePlatform(fakeRuntime({ sampleError: { code: 'refused', message: 'no' } }))
    expect(await caught(p.ask('hi'))).toEqual({ code: 'refused', message: 'no' })
    const q = await createClaudePlatform(fakeRuntime({ sampleError: new Error('boom') }))
    expect(await caught(q.askJson('hi'))).toEqual({ code: 'upstream_error', message: 'boom' })
  })

  it('uploads via assets and loads bytes from /_blob/<id>', async () => {
    const rt = fakeRuntime()
    const fetchFn = vi.fn(async (url: string) => {
      const id = url.replace('/_blob/', '')
      const blob = rt.uploads.get(id)
      // jsdom's Blob is not Node's, so hand Response the bytes.
      return blob ? new Response(new Uint8Array(await blob.arrayBuffer())) : new Response('', { status: 404 })
    })
    const p = await createClaudePlatform(rt, fetchFn as unknown as typeof fetch)
    const f = await p.files.upload(new Blob([new Uint8Array([7, 8])], { type: 'application/pdf' }))
    expect(f.url).toBe(`/_blob/${f.id}`)
    expect(new Uint8Array(await p.files.load(f.id))).toEqual(new Uint8Array([7, 8]))
    await p.files.delete(f.id)
    expect((await caught(p.files.load(f.id))).code).toBe('file_unavailable')
  })
})

describe('guardedStore', () => {
  function recording(): Store & { writes: string[] } {
    const writes: string[] = []
    const data = new Map<string, unknown>()
    return {
      writes,
      get: async (k) => (data.get(k) as Record<string, unknown>) ?? null,
      put: async (k, d) => {
        writes.push(`start ${k} ${JSON.stringify(d)}`)
        await new Promise((r) => setTimeout(r, 5))
        data.set(k, d)
        writes.push(`end ${k}`)
      },
      delete: async (k) => {
        data.delete(k)
      },
      list: async () => [],
    }
  }

  it('runs writes to one key one at a time, in order', async () => {
    const base = recording()
    const s = guardedStore(base)
    await Promise.all([s.put('doc_a', { n: 1 }), s.put('doc_a', { n: 2 })])
    expect(base.writes).toEqual(['start doc_a {"n":1}', 'end doc_a', 'start doc_a {"n":2}', 'end doc_a'])
  })

  it('skips a write when nothing changed', async () => {
    const base = recording()
    const s = guardedStore(base)
    await s.put('doc_a', { n: 1 })
    await s.put('doc_a', { n: 1 })
    expect(base.writes.filter((w) => w.startsWith('start'))).toHaveLength(1)
  })

  it('keeps going after a failed write', async () => {
    let fail = true
    const s = guardedStore({
      ...recording(),
      put: async () => {
        if (fail) {
          fail = false
          throw { code: 'unavailable', message: 'x' }
        }
      },
    })
    await expect(s.put('doc_a', { n: 1 })).rejects.toMatchObject({ code: 'unavailable' })
    await expect(s.put('doc_a', { n: 1 })).resolves.toBeUndefined()
  })
})

describe('errors and timeout', () => {
  it('maps each code to what the UI should do', () => {
    expect(actionFor({ code: 'not_granted', message: '' })).toBe('hide-tutor')
    expect(actionFor({ code: 'images_unavailable', message: '' })).toBe('text-only')
    expect(actionFor({ code: 'rate_limited', message: '' })).toBe('retry-later')
    expect(actionFor({ code: 'invalid_json', message: '' })).toBe('try-again')
    expect(actionFor({ code: 'refused', message: '' })).toBe('clear')
    expect(actionFor({ code: 'upstream_error', message: '' })).toBe('interrupted')
    expect(actionFor({ code: 'something_new', message: '' })).toBe('interrupted')
    expect(actionFor({ code: 'cancelled', message: '' })).toBe('idle')
    expect(describeError({ code: 'rate_limited', message: '', reason: 'usage_limit' })).toMatch(/usage limit/)
    expect(describeError({ code: 'paid_key_refused', message: 'An API key was found (apiKeyHelper).' })).toMatch(/API key was found/)
    expect(toPlatformError('x')).toEqual({ code: 'upstream_error', message: 'x' })
  })

  it('times out a load after the limit and clears the timer when it settles', async () => {
    vi.useFakeTimers()
    try {
      const never = new Promise<never>(() => {})
      const p = withTimeout(never, 'load', 10_000)
      const assertion = expect(p).rejects.toMatchObject({ code: 'timeout' })
      await vi.advanceTimersByTimeAsync(10_000)
      await assertion
      await expect(withTimeout(Promise.resolve(1), 'load')).resolves.toBe(1)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})
