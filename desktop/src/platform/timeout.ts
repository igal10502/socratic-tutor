import { PLATFORM_CODES, type PlatformError } from './types.ts'

export const LOAD_TIMEOUT_MS = 10_000

/**
 * Reject with `timeout` if `promise` has not settled after `ms`. The timer is
 * cleared as soon as data or an error arrives (SPEC.md 4.2). Never reloads.
 */
export function withTimeout<T>(promise: Promise<T>, what: string, ms = LOAD_TIMEOUT_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      const err: PlatformError = { code: PLATFORM_CODES.timeout, message: `${what} did not answer within ${ms} ms` }
      reject(err)
    }, ms)
    promise.then(
      (v) => {
        clearTimeout(timer)
        resolve(v)
      },
      (e: unknown) => {
        clearTimeout(timer)
        reject(e)
      },
    )
  })
}
