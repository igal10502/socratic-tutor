// An in-memory stand-in for window.claude, shaped like runtime contract 0.2.101,
// so claudePlatform can be tested without claude.ai.
import type {
  ClaudeRuntime,
  RawAssets,
  RawCollectionRef,
  RawDb,
  RawDocRef,
  RawDocSnapshot,
  RawQuery,
  RawSample,
  RawSampleOptions,
  RawUser,
} from '../platform/runtime.ts'

export interface FakeOptions {
  nulls?: Array<'sample' | 'db' | 'assets' | 'user'>
  uid?: string | null
  images?: boolean
  /** What sample() rejects with, if set. */
  sampleError?: unknown
}

export interface FakeRuntime extends ClaudeRuntime {
  docs: Map<string, Record<string, unknown>>
  sampleCalls: Array<{ input: unknown; options: RawSampleOptions | undefined }>
  uploads: Map<string, Blob>
}

function snapshot(path: string, data: Record<string, unknown> | undefined): RawDocSnapshot {
  return {
    id: path.split('/').pop()!,
    exists: data !== undefined,
    data: () => (data ? structuredClone(data) : undefined),
    metadata: { fromCache: false, hasPendingWrites: false },
  }
}

export function fakeRuntime(opts: FakeOptions = {}): FakeRuntime {
  const docs = new Map<string, Record<string, unknown>>()
  const sampleCalls: FakeRuntime['sampleCalls'] = []
  const uploads = new Map<string, Blob>()

  const docRef = (path: string): RawDocRef => ({
    id: path.split('/').pop()!,
    path,
    get: async () => snapshot(path, docs.get(path)),
    set: async (data) => {
      docs.set(path, structuredClone(data))
    },
    update: async (data) => {
      const cur = docs.get(path)
      if (!cur) throw { code: 'invalid_argument', message: 'no such document' }
      docs.set(path, { ...cur, ...structuredClone(data) })
    },
    delete: async () => {
      docs.delete(path)
    },
    onSnapshot: () => () => {},
    collection: (sub) => collection(`${path}/${sub}`),
  })

  const query = (path: string, filters: Array<[string, unknown]>): RawQuery => ({
    where: (field, op, value) => {
      if (op !== '==') throw new Error('fake supports == only')
      return query(path, [...filters, [field, value]])
    },
    orderBy: () => query(path, filters),
    limit: () => query(path, filters),
    get: async () => {
      const found = [...docs.entries()]
        .filter(([p]) => p.startsWith(`${path}/`) && !p.slice(path.length + 1).includes('/'))
        .filter(([, d]) => filters.every(([f, v]) => d[f] === v))
        .map(([p, d]) => snapshot(p, d))
      return { docs: found, size: found.length, empty: found.length === 0, metadata: { fromCache: false, hasPendingWrites: false } }
    },
    onSnapshot: () => () => {},
  })

  const collection = (path: string): RawCollectionRef => {
    if (path.split('/').length % 2 !== 1) throw new TypeError(`collection path needs an odd segment count: ${path}`)
    return { ...query(path, []), path, doc: (id = crypto.randomUUID()) => docRef(`${path}/${id}`) }
  }

  const db: RawDb = {
    doc: (path) => docRef(path),
    collection,
  }

  const sample = Object.assign(
    async (input: unknown, options?: RawSampleOptions) => {
      sampleCalls.push({ input, options })
      if (opts.sampleError) throw opts.sampleError
      options?.onText?.({ text: 'hi', delta: 'hi' })
      return { text: 'hi', truncated: false }
    },
    {
      json: async (input: unknown, options?: RawSampleOptions) => {
        sampleCalls.push({ input, options })
        if (opts.sampleError) throw opts.sampleError
        return { ok: true }
      },
      limits: async () => ({
        maxPromptBytes: 262144,
        ...(opts.images === false ? {} : { images: { maxCount: 20, maxInputBytes: 5_000_000, mediaTypes: ['image/jpeg'] } }),
      }),
    },
  ) as unknown as RawSample

  let n = 0
  const assets: RawAssets = {
    upload: async (blob) => {
      const id = `a${String(++n).padStart(31, '0')}`
      uploads.set(id, blob)
      return { id, url: `/_blob/${id}`, sizeBytes: blob.size, contentType: blob.type }
    },
    list: async () => ({ assets: [], usage: {} }),
    delete: async (id) => ({ deleted: uploads.delete(id) }),
  }

  const uid = opts.uid === undefined ? 'u_test' : opts.uid
  const user: RawUser = {
    id: async () => uid,
    isOwner: async () => true,
    canEdit: async () => true,
    can: async () => true,
  }

  const caps = { sample, db, assets, user }
  return {
    docs,
    sampleCalls,
    uploads,
    use: (async (name: keyof typeof caps) => (opts.nulls?.includes(name) ? null : caps[name])) as ClaudeRuntime['use'],
  }
}
