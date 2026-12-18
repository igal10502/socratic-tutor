// Local mock platform for `npm run dev` and tests (A-03): IndexedDB (or memory) for
// the store and files, scripted tutor replies with fake latency and streaming.
// It never touches the network or a model.
import { JSON_FIXTURES, TEXT_FIXTURES } from './dev/fixtures/index.ts'
import { unavailable } from './errors.ts'
import { bestKV, type KV } from './kv.ts'
import { assertKind, guardedStore } from './store.ts'
import {
  PLATFORM_CODES,
  WEB_FILE_LIMITS,
  type AskInput,
  type AskOptions,
  type CapabilityName,
  type CapabilityState,
  type Platform,
  type PlatformError,
  type StoreDoc,
} from './types.ts'

export const DEV_SETTINGS_KEY = 'studydesk.dev'

export interface DevSettings {
  /** Capabilities to report as unavailable, to exercise A-02 states. */
  unavailable?: CapabilityName[]
  /** Delay before the first streamed text, in ms. */
  latencyMs?: number
}

export interface DevOptions extends DevSettings {
  storeKV?: KV
  fileKV?: KV
  /** Delay between streamed chunks, in ms. */
  chunkMs?: number
  userId?: string
}

export interface DevControls {
  /** Make the next ask/askJson reject with this code (one-shot). null clears it. */
  failNext(code: string | null, extra?: Partial<PlatformError>): void
  /** Number of ask/askJson calls so far. */
  calls(): number
}

export type DevPlatform = Platform & { dev: DevControls }

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('aborted', 'AbortError'))
    const t = setTimeout(resolve, ms)
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t)
        reject(new DOMException('aborted', 'AbortError'))
      },
      { once: true },
    )
  })

function validateInput(input: AskInput): PlatformError | null {
  if (typeof input === 'string') return input.trim() ? null : { code: 'invalid_request', message: 'empty input' }
  if (input.length === 0 || input[0].role !== 'user' || input[input.length - 1].role !== 'user') {
    return { code: 'invalid_request', message: 'turns must start and end with a user turn' }
  }
  return null
}

/** Split into chunks of a few words so streaming looks real. */
function chunks(text: string): string[] {
  return text.match(/\S+\s*/g) ?? [text]
}

export function readDevSettings(): DevSettings {
  try {
    const raw = localStorage.getItem(DEV_SETTINGS_KEY)
    return raw ? (JSON.parse(raw) as DevSettings) : {}
  } catch {
    return {}
  }
}

export async function createDevPlatform(opts: DevOptions = {}): Promise<DevPlatform> {
  const latencyMs = opts.latencyMs ?? 600
  const chunkMs = opts.chunkMs ?? 30
  const storeKV = opts.storeKV ?? (await bestKV('studydesk-dev-store'))
  const fileKV = opts.fileKV ?? (await bestKV('studydesk-dev-files'))
  const uid = opts.userId ?? 'dev-user'
  const off = new Set(opts.unavailable ?? [])

  let pendingFailure: PlatformError | null = null
  let callCount = 0

  const state = (name: CapabilityName, reason: string): CapabilityState =>
    off.has(name) ? { available: false, reason: `${reason} (dev mock)` } : { available: true }
  const capabilities: Record<CapabilityName, CapabilityState> = {
    sample: state('sample', "Claude isn't available in this view, so the tutor is off."),
    images: off.has('sample')
      ? { available: false, reason: 'No Claude in this view (dev mock).' }
      : state('images', "Page images can't be sent to Claude here, so the tutor reads text only."),
    db: state('db', "Saving isn't available in this view."),
    assets: state('assets', 'Uploading PDFs needs edit access to this artifact.'),
    user: state('user', 'No signed-in Claude user in this view.'),
  }

  /** Shared prelude: availability, validation, a forced failure, latency, abort. */
  async function begin(input: AskInput, o: AskOptions | undefined): Promise<void> {
    if (off.has('sample')) throw unavailable('Claude')
    const bad = validateInput(input)
    if (bad) throw bad
    if (o?.images?.length && off.has('images')) {
      throw { code: 'images_unavailable', message: 'images are off (dev mock)' } satisfies PlatformError
    }
    callCount++
    try {
      await sleep(latencyMs, o?.signal)
    } catch {
      throw { code: 'cancelled', message: 'cancelled' } satisfies PlatformError
    }
    if (pendingFailure) {
      const f = pendingFailure
      pendingFailure = null
      throw f
    }
  }

  async function stream(text: string, o: AskOptions | undefined): Promise<void> {
    let sofar = ''
    for (const c of chunks(text)) {
      sofar += c
      o?.onText?.(sofar)
      try {
        await sleep(chunkMs, o?.signal)
      } catch {
        throw { code: 'cancelled', message: 'cancelled', text: sofar } satisfies PlatformError
      }
    }
  }

  const fileUrls = new Map<string, string>()

  return {
    kind: 'dev',
    fileLimits: WEB_FILE_LIMITS,
    capabilities,
    dev: {
      failNext: (code, extra) => {
        pendingFailure = code ? { code, message: `forced ${code} (dev mock)`, ...extra } : null
      },
      calls: () => callCount,
    },
    ask: async (input, o) => {
      await begin(input, o)
      const text = TEXT_FIXTURES[o?.fixture ?? 'default'] ?? TEXT_FIXTURES.default
      await stream(text, o)
      return { text, truncated: false }
    },
    askJson: async (input, o) => {
      await begin(input, o)
      const fx = JSON_FIXTURES[o?.fixture ?? 'default'] ?? JSON_FIXTURES.default
      const all = typeof input === 'string' ? input : input.map((t) => t.content).join('\n\n')
      const value = typeof fx === 'function' ? (fx as (s: string) => unknown)(all) : fx
      await stream(JSON.stringify(value), o)
      return structuredClone(value)
    },
    limits: async () =>
      off.has('sample')
        ? null
        : {
            maxPromptBytes: 262144,
            images: off.has('images')
              ? null
              : { maxCount: 20, maxInputBytes: 20 * 1024 * 1024, mediaTypes: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'] },
          },
    store: off.has('db')
      ? {
          get: () => Promise.reject(unavailable('Saving')),
          put: () => Promise.reject(unavailable('Saving')),
          delete: () => Promise.reject(unavailable('Saving')),
          list: () => Promise.reject(unavailable('Saving')),
        }
      : guardedStore({
          get: async (key) => (await storeKV.get<StoreDoc>(key)) ?? null,
          put: (key, doc) => storeKV.set(key, doc),
          delete: (key) => storeKV.delete(key),
          list: async (kind) => {
            assertKind(kind)
            const keys = (await storeKV.keys()).filter((k) => k.startsWith(`${kind}_`)).sort()
            const rows: Array<[string, StoreDoc]> = []
            for (const k of keys) {
              const doc = await storeKV.get<StoreDoc>(k)
              if (doc) rows.push([k, doc])
            }
            return rows
          },
        }),
    files: {
      upload: async (file) => {
        if (off.has('assets')) throw unavailable('Uploading')
        if (file.size > WEB_FILE_LIMITS.pdfBytes) {
          throw { code: 'too_large', message: 'PDFs are limited to 20 MB each on claude.ai' } satisfies PlatformError
        }
        const id = crypto.randomUUID().replace(/-/g, '')
        const bytes = await file.arrayBuffer()
        const contentType = file.type || 'application/pdf'
        await fileKV.set(id, { bytes, contentType })
        const url = typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : `dev-blob:${id}`
        fileUrls.set(id, url)
        return { id, url, sizeBytes: file.size, contentType }
      },
      load: async (id) => {
        const rec = await fileKV.get<{ bytes: ArrayBuffer }>(id)
        if (!rec) throw { code: PLATFORM_CODES.fileUnavailable, message: 'no such file (dev mock)' } satisfies PlatformError
        return rec.bytes
      },
      delete: async (id) => {
        if (off.has('assets')) throw unavailable('Deleting files')
        await fileKV.delete(id)
        const url = fileUrls.get(id)
        if (url && typeof URL.revokeObjectURL === 'function' && url.startsWith('blob:')) URL.revokeObjectURL(url)
        fileUrls.delete(id)
      },
    },
    userId: () => (off.has('user') ? null : uid),
  }
}
