// Loading helpers shared by the pages.
import { useCallback, useEffect, useRef, useState } from 'react'
import { describeError, toPlatformError } from '../platform/errors.ts'

/** One line of user-facing text for any error the app catches. */
export function errorText(e: unknown): string {
  if (e && typeof e === 'object' && 'code' in e) {
    const err = toPlatformError(e)
    if (err.code === 'invalid_argument' || err.code === 'quota_exceeded') return `Couldn't save: ${err.message}`
    return describeError(err)
  }
  return e instanceof Error ? e.message : String(e)
}

export interface Loaded<T> {
  data: T | undefined
  error: string | null
  loading: boolean
  /** Load again; only ever called from a user action (never in a loop). */
  reload: () => void
}

/**
 * Run `load` when `key` changes (or on reload). Results from a superseded run are
 * dropped. Loads time out through the store (10 s, SPEC.md 4.2) and never retry
 * by themselves.
 */
export function useLoad<T>(key: string, load: () => Promise<T>): Loaded<T> {
  const [nonce, setNonce] = useState(0)
  const runKey = `${key}#${nonce}`
  const [state, setState] = useState<{ runKey: string; data?: T; error: string | null } | null>(null)
  const loaderRef = useRef(load)
  useEffect(() => {
    loaderRef.current = load
  })
  useEffect(() => {
    let alive = true
    loaderRef.current().then(
      (data) => alive && setState({ runKey, data, error: null }),
      (e: unknown) => alive && setState({ runKey, error: errorText(e) }),
    )
    return () => {
      alive = false
    }
  }, [runKey])
  const reload = useCallback(() => setNonce((n) => n + 1), [])
  const done = state?.runKey === runKey
  return {
    data: done ? state.data : undefined,
    error: done ? state.error : null,
    loading: !done,
    reload,
  }
}
