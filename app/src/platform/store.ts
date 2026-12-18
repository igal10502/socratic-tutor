import type { PlatformError, Store, StoreDoc } from './types.ts'

/** Store keys: `<kind>_<rest>`, kind = lowercase letters, rest = db-safe characters. */
const KEY_RE = /^([a-z]+)_[A-Za-z0-9_\-.~:@+]{1,180}$/

export function kindOf(key: string): string {
  const m = KEY_RE.exec(key)
  if (!m) {
    const err: PlatformError = { code: 'invalid_argument', message: `bad store key: ${JSON.stringify(key)}` }
    throw err
  }
  return m[1]
}

export function assertKind(kind: string): void {
  if (!/^[a-z]+$/.test(kind)) {
    const err: PlatformError = { code: 'invalid_argument', message: `bad store kind: ${JSON.stringify(kind)}` }
    throw err
  }
}

/**
 * Wrap a Store so that writes to one key run one at a time, in order, and a put
 * whose body equals the last body written for that key is skipped (SPEC.md 4.2:
 * "one write at a time per document, and only write when something changed").
 */
export function guardedStore(base: Store): Store {
  const queues = new Map<string, Promise<unknown>>()
  const lastWritten = new Map<string, string>()

  function enqueue<T>(key: string, job: () => Promise<T>): Promise<T> {
    const prev = queues.get(key) ?? Promise.resolve()
    const next = prev.then(job, job)
    const tail = next.catch(() => undefined)
    queues.set(key, tail)
    void tail.then(() => {
      if (queues.get(key) === tail) queues.delete(key)
    })
    return next
  }

  return {
    get: async (key) => {
      kindOf(key)
      const doc = await base.get(key)
      lastWritten.set(key, JSON.stringify(doc))
      return doc
    },
    put: (key, doc: StoreDoc) => {
      try {
        kindOf(key)
      } catch (e) {
        return Promise.reject(e)
      }
      const body = JSON.stringify(doc)
      return enqueue(key, async () => {
        if (lastWritten.get(key) === body) return
        await base.put(key, JSON.parse(body) as StoreDoc)
        lastWritten.set(key, body)
      })
    },
    delete: (key) => {
      try {
        kindOf(key)
      } catch (e) {
        return Promise.reject(e)
      }
      return enqueue(key, async () => {
        await base.delete(key)
        lastWritten.set(key, 'null')
      })
    },
    list: async (kind, prefix) => {
      assertKind(kind)
      const want = prefix && prefix.startsWith(`${kind}_`) ? prefix : undefined
      // Stores that can't filter by prefix return the whole kind; narrow it here.
      const rows = (await base.list(kind, want)).filter(([k]) => !want || k.startsWith(want))
      for (const [key, doc] of rows) lastWritten.set(key, JSON.stringify(doc))
      return rows
    },
  }
}
