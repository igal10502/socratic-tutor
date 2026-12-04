// A tiny key-value store used by the dev mock (store + files) and, on claude.ai,
// only for per-browser conveniences. Durable state on claude.ai lives in `db`.

export interface KV {
  get<T>(key: string): Promise<T | undefined>
  set(key: string, value: unknown): Promise<void>
  delete(key: string): Promise<void>
  keys(): Promise<string[]>
}

export function memoryKV(): KV {
  const map = new Map<string, unknown>()
  return {
    get: async <T>(key: string) => (map.has(key) ? (structuredClone(map.get(key)) as T) : undefined),
    set: async (key, value) => {
      map.set(key, structuredClone(value))
    },
    delete: async (key) => {
      map.delete(key)
    },
    keys: async () => [...map.keys()],
  }
}

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
}

/** IndexedDB-backed KV (one object store). Throws if IndexedDB is unavailable. */
export async function indexedDbKV(dbName: string, storeName = 'kv'): Promise<KV> {
  if (typeof indexedDB === 'undefined') throw new Error('IndexedDB is not available')
  const open = indexedDB.open(dbName, 1)
  open.onupgradeneeded = () => {
    if (!open.result.objectStoreNames.contains(storeName)) open.result.createObjectStore(storeName)
  }
  const db = await req(open)
  const tx = (mode: IDBTransactionMode) => db.transaction(storeName, mode).objectStore(storeName)
  return {
    get: async <T>(key: string) => (await req(tx('readonly').get(key))) as T | undefined,
    set: async (key, value) => {
      await req(tx('readwrite').put(value, key))
    },
    delete: async (key) => {
      await req(tx('readwrite').delete(key))
    },
    keys: async () => (await req(tx('readonly').getAllKeys())).map(String),
  }
}

/** IndexedDB when it works (the artifact sandbox may refuse it), memory otherwise. */
export async function bestKV(dbName: string): Promise<KV> {
  try {
    return await indexedDbKV(dbName)
  } catch {
    return memoryKV()
  }
}
