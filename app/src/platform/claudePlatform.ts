// The ONLY module (with check/) that touches window.claude. Maps the Platform
// interface onto the artifact runtime: sample, db, assets, user (SPEC.md 3-4).
import { toPlatformError, unavailable } from './errors.ts'
import type { ClaudeRuntime, RawAssets, RawDb, RawSample, RawSampleLimits, RawSampleOptions, RawUser } from './runtime.ts'
import { assertKind, guardedStore, kindOf } from './store.ts'
import { withTimeout } from './timeout.ts'
import {
  PLATFORM_CODES,
  WEB_FILE_LIMITS,
  type AskInput,
  type AskOptions,
  type CapabilityName,
  type CapabilityState,
  type Files,
  type Platform,
  type PlatformError,
  type Store,
  type StoreDoc,
} from './types.ts'

/** assets cap per file (SPEC.md 4.3). */
export const MAX_UPLOAD_BYTES = WEB_FILE_LIMITS.pdfBytes

/** Field holding the key's kind, so `list(kind)` is one `where` query. Stripped on read. */
const KIND_FIELD = '_kind'

async function settleOrNull<T>(p: () => Promise<T | null>): Promise<T | null> {
  try {
    return await p()
  } catch {
    return null
  }
}

function rawOptions(opts: AskOptions | undefined): RawSampleOptions {
  const o: RawSampleOptions = {}
  if (!opts) return o
  const { onText } = opts
  if (onText) o.onText = ({ text }) => onText(text)
  if (opts.signal) o.signal = opts.signal
  if (opts.images && opts.images.length > 0) o.images = opts.images
  if (opts.tier) o.modelTier = opts.tier
  if (opts.effort) o.effort = opts.effort
  if (opts.cache !== undefined) o.cache = opts.cache
  return o
}

function stripKind(data: Record<string, unknown> | undefined): StoreDoc {
  const doc: StoreDoc = { ...(data ?? {}) }
  delete doc[KIND_FIELD]
  return doc
}

export function dbStore(db: RawDb, uid: string): Store {
  // Collection data/users/<uid> (3 segments); each key is a document in it.
  const col = db.collection(`data/users/${uid}`)
  return guardedStore({
    get: async (key) => {
      const snap = await withTimeout(col.doc(key).get(), `store.get(${key})`)
      return snap.exists ? stripKind(snap.data()) : null
    },
    put: async (key, doc) => {
      await col.doc(key).set({ ...doc, [KIND_FIELD]: kindOf(key) })
    },
    delete: async (key) => {
      await col.doc(key).delete()
    },
    list: async (kind) => {
      assertKind(kind)
      const snap = await withTimeout(col.where(KIND_FIELD, '==', kind).get(), `store.list(${kind})`)
      return snap.docs
        .filter((d) => d.exists)
        .map((d): [string, StoreDoc] => [d.id, stripKind(d.data())])
        .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    },
  })
}

function unavailableStore(what: string): Store {
  const fail = () => Promise.reject(unavailable(what))
  return { get: fail, put: fail, delete: fail, list: fail }
}

function wrapErrors<T>(p: Promise<T>): Promise<T> {
  return p.catch((e: unknown) => {
    throw toPlatformError(e)
  })
}

export function assetFiles(assets: RawAssets | null, fetchFn: typeof fetch = fetch): Files {
  return {
    upload: (file) => {
      if (!assets) return Promise.reject(unavailable('Uploading'))
      if (file.size > MAX_UPLOAD_BYTES) {
        const err: PlatformError = { code: 'too_large', message: 'PDFs are limited to 20 MB each on claude.ai' }
        return Promise.reject(err)
      }
      return wrapErrors(assets.upload(file, { type: file.type || 'application/pdf' }))
    },
    load: async (id) => {
      let res: Response
      try {
        res = await withTimeout(fetchFn(`/_blob/${encodeURIComponent(id)}`), 'file load')
      } catch (e) {
        const err = toPlatformError(e)
        if (err.code === PLATFORM_CODES.timeout) throw err
        throw { code: PLATFORM_CODES.fileUnavailable, message: err.message } satisfies PlatformError
      }
      if (!res.ok) {
        throw { code: PLATFORM_CODES.fileUnavailable, message: `HTTP ${res.status}` } satisfies PlatformError
      }
      return res.arrayBuffer()
    },
    delete: async (id) => {
      if (!assets) throw unavailable('Deleting files')
      await wrapErrors(assets.delete(id))
    },
  }
}

export async function createClaudePlatform(runtime: ClaudeRuntime, fetchFn: typeof fetch = fetch): Promise<Platform> {
  const [sample, db, assets, user] = await Promise.all([
    settleOrNull<RawSample>(() => runtime.use('sample')),
    settleOrNull<RawDb>(() => runtime.use('db')),
    settleOrNull<RawAssets>(() => runtime.use('assets')),
    settleOrNull<RawUser>(() => runtime.use('user')),
  ])
  const uid = user ? await settleOrNull(() => user.id()) : null
  const rawLimits: RawSampleLimits | null = sample ? await settleOrNull(() => sample.limits()) : null

  const on: CapabilityState = { available: true }
  const capabilities: Record<CapabilityName, CapabilityState> = {
    sample: sample ? on : { available: false, reason: "Claude isn't available in this view, so the tutor is off." },
    images:
      sample && rawLimits?.images
        ? on
        : { available: false, reason: "Page images can't be sent to Claude here, so the tutor reads text only." },
    db:
      db && uid
        ? on
        : {
            available: false,
            reason: db ? 'Sign in to Claude to save your progress.' : "Saving isn't available in this view.",
          },
    assets: assets ? on : { available: false, reason: 'Uploading PDFs needs edit access to this artifact.' },
    user: uid ? on : { available: false, reason: 'No signed-in Claude user in this view.' },
  }

  return {
    kind: 'claude',
    fileLimits: WEB_FILE_LIMITS,
    capabilities,
    ask: (input: AskInput, opts?: AskOptions) => {
      if (!sample) return Promise.reject(unavailable('Claude'))
      return wrapErrors(sample(input, rawOptions(opts))).then((r) => ({ text: r.text, truncated: r.truncated }))
    },
    askJson: (input: AskInput, opts?: AskOptions) => {
      if (!sample) return Promise.reject(unavailable('Claude'))
      return wrapErrors(sample.json<unknown>(input, rawOptions(opts)))
    },
    limits: async () =>
      rawLimits
        ? { maxPromptBytes: rawLimits.maxPromptBytes, images: rawLimits.images ?? null }
        : null,
    store: db && uid ? dbStore(db, uid) : unavailableStore('Saving'),
    files: assetFiles(assets, fetchFn),
    userId: () => uid,
  }
}
