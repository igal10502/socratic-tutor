import { describe, expect, it, vi } from 'vitest'
import type { DesktopBridge } from './desktop.ts'
import { createDesktopPlatform, parseJsonReply } from './desktopPlatform.ts'

describe('parseJsonReply', () => {
  it('reads plain JSON, fenced JSON and JSON with chatter', () => {
    expect(parseJsonReply('{"a":1}')).toEqual({ a: 1 })
    expect(parseJsonReply('```json\n[1,2]\n```')).toEqual([1, 2])
    expect(parseJsonReply('Here you go: {"q":"x"} hope it helps')).toEqual({ q: 'x' })
  })
  it('rejects with invalid_json', () => {
    expect(() => parseJsonReply('nope')).toThrow()
    try {
      parseJsonReply('nope')
    } catch (e) {
      expect((e as { code: string }).code).toBe('invalid_json')
    }
  })
})

let lastTask: string | undefined
let lastListPrefix: string | undefined
let lastOpts: Record<string, unknown> | undefined

function bridge(found: boolean): DesktopBridge {
  const mem = new Map<string, Record<string, unknown>>()
  return {
    version: 1,
    store: {
      get: async (k) => mem.get(k) ?? null,
      put: async (k, d) => void mem.set(k, d),
      delete: async (k) => void mem.delete(k),
      list: async (kind, prefix) => {
        lastListPrefix = prefix
        return [...mem].filter(([k]) => k.startsWith(prefix ?? `${kind}_`)).sort()
      },
    },
    files: { upload: vi.fn(), load: vi.fn(), delete: vi.fn() },
    ai: {
      ask: async (_id, _input, opts, onEvent) => {
        lastTask = opts.task
        lastOpts = opts
        onEvent?.({ type: 'text', text: 'Hel' })
        onEvent?.({ type: 'text', text: 'Hello' })
        return { text: opts.json ? '{"x":2}' : 'Hello', truncated: false }
      },
      visual: async () => ({ html: '<html></html>' }),
      host: async () => 'app://visual/abc',
      cancel: vi.fn(),
      status: async () => ({
        tasks: [],
        providers: [],
        status: {
          claude: { found, ready: found, verified: null },
          gemini: { found: false, ready: false, verified: null },
          codex: { found: false, ready: false, verified: null },
          ollama: { found: false, ready: false, verified: null },
        },
        settings: {
          providers: { claude: {}, gemini: {}, codex: {}, ollama: {} },
          routes: { explain: 'claude', chat: 'claude', check: 'claude', organize: 'claude', read: 'claude', visuals: 'gemini' },
          verified: {},
        },
      }),
      setup: vi.fn(),
      clearCache: vi.fn(),
      test: vi.fn(),
      saveSettings: vi.fn(),
    },
    openDataFolder: vi.fn(),
    backup: { export: vi.fn(async () => ({ canceled: true })), import: vi.fn(async () => ({ canceled: true })) },
    updates: { state: vi.fn(), check: vi.fn(), download: vi.fn(), install: vi.fn(), onChange: () => () => {} },
  }
}

describe('desktop platform', () => {
  it('streams text, parses JSON and stores locally', async () => {
    const p = await createDesktopPlatform(bridge(true))
    expect(p.kind).toBe('desktop')
    const seen: string[] = []
    const r = await p.ask('hi', { onText: (t) => seen.push(t) })
    expect(r.text).toBe('Hello')
    expect(seen).toEqual(['Hel', 'Hello'])
    expect(await p.askJson('j', { task: 'check' })).toEqual({ x: 2 })
    expect(lastTask).toBe('check')
    await p.ask('again', { cache: { gcTime: 1000 }, effort: 'low', task: 'explain' })
    expect(lastOpts).toMatchObject({ cache: { gcTime: 1000 }, effort: 'low' })
    await p.store.put('course_a', { n: 1 })
    expect(await p.store.list('course')).toEqual([['course_a', { n: 1 }]])
    await p.store.put('page_d1_1', { n: 1 })
    await p.store.put('page_d2_1', { n: 2 })
    expect(await p.store.list('page', 'page_d2_')).toEqual([['page_d2_1', { n: 2 }]])
    expect(lastListPrefix).toBe('page_d2_')
    // a prefix of another kind is ignored, never widened
    expect((await p.store.list('page', 'course_')).map(([k]) => k)).toEqual(['page_d1_1', 'page_d2_1'])
    expect(await p.visuals?.host('<html></html>')).toBe('app://visual/abc')
  })
  it('turns the tutor off with a reason when no AI is set up', async () => {
    const p = await createDesktopPlatform(bridge(false))
    expect(p.capabilities.sample.available).toBe(false)
    await expect(p.ask('hi')).rejects.toMatchObject({ code: 'unavailable' })
  })
})

describe('task routing labels', async () => {
  const { taskOf } = await import('../tutor/client.ts')
  it('sends each kind of call to its task', () => {
    expect(taskOf({ fixture: 'default' })).toBe('explain')
    expect(taskOf({ fixture: 'chat' })).toBe('chat')
    expect(taskOf({ fixture: 'grade' })).toBe('check')
    expect(taskOf({ fixture: 'skillMap' })).toBe('organize')
    expect(taskOf({ fixture: 'vision' })).toBe('read')
    expect(taskOf({ fixture: 'something-new' })).toBe('explain')
  })
})
