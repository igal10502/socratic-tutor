import { PLATFORM_CODES, type PlatformError } from './types.ts'

/** Normalise anything a runtime call rejected with into a PlatformError. */
export function toPlatformError(e: unknown): PlatformError {
  if (e && typeof e === 'object' && typeof (e as { code?: unknown }).code === 'string') {
    const o = e as { code: string; message?: unknown; text?: unknown; reason?: unknown }
    const err: PlatformError = {
      code: o.code,
      message: typeof o.message === 'string' ? o.message : o.code,
    }
    if (typeof o.text === 'string') err.text = o.text
    if (typeof o.reason === 'string') err.reason = o.reason
    return err
  }
  const message = e instanceof Error ? e.message : String(e)
  return { code: 'upstream_error', message }
}

export function isPlatformError(e: unknown): e is PlatformError {
  return !!e && typeof e === 'object' && typeof (e as PlatformError).code === 'string'
}

export function unavailable(what: string): PlatformError {
  return { code: PLATFORM_CODES.unavailable, message: `${what} is not available in this view` }
}

/** Codes after which the tutor is hidden for the rest of this view (SPEC.md 4.1). */
export const HIDE_TUTOR_CODES = new Set([
  'not_granted',
  'sampling_disabled',
  'not_declared',
  'capability_disabled',
  'capability_removed',
  PLATFORM_CODES.unavailable,
])

/**
 * What the UI does for each sample error code (SPEC.md 4.1). Never retry
 * automatically: every retry is a button the user presses.
 */
export type ErrorAction = 'hide-tutor' | 'text-only' | 'retry-later' | 'try-again' | 'clear' | 'interrupted' | 'idle'

export function actionFor(err: PlatformError): ErrorAction {
  if (HIDE_TUTOR_CODES.has(err.code)) return 'hide-tutor'
  switch (err.code) {
    case 'images_unavailable':
      return 'text-only'
    case 'rate_limited':
    case 'session_expired':
      return 'retry-later'
    case 'invalid_json':
    case 'image_rejected':
    case 'empty_completion':
    case 'prompt_too_large':
      return 'try-again'
    case 'refused':
      return 'clear'
    case 'cancelled':
      return 'idle'
    default:
      return 'interrupted'
  }
}

/** One line of user-facing copy per code. */
export function describeError(err: PlatformError): string {
  switch (err.code) {
    case 'not_granted':
      return 'The tutor needs your permission to use Claude. Reload the page to be asked again.'
    case 'sampling_disabled':
      return 'Claude is not available for this account, so the tutor is off.'
    case 'not_declared':
    case 'capability_disabled':
    case 'capability_removed':
    case PLATFORM_CODES.unavailable:
      return 'The tutor is not available in this view. The reader still works.'
    case 'images_unavailable':
      return 'Page images cannot be sent here, so the tutor reads the text only.'
    case 'rate_limited':
      return err.reason === 'usage_limit'
        ? 'You have reached your usage limit for this AI. Try again later.'
        : 'Too many requests right now. Wait a moment, then try again.'
    case 'session_expired':
      return 'Your Claude session expired. Sign in again, then retry.'
    case 'invalid_json':
      return 'The tutor sent an answer the app could not read. Try again.'
    case 'refused':
      return 'Claude declined this request. Try rephrasing it.'
    case 'prompt_too_large':
      return 'That request was too large. Try a smaller selection.'
    case 'image_rejected':
      return 'The page image could not be sent. Try again.'
    case 'empty_completion':
      return 'The tutor returned an empty answer. Try again.'
    case PLATFORM_CODES.timeout:
      return "Couldn't load your data. Check your connection and reload."
    case PLATFORM_CODES.fileUnavailable:
      return "Couldn't load this PDF. Re-select the file to open it again."
    case 'cancelled':
      return ''
    // Desktop app: the AI picked for this task isn't set up, or took too long. Its message says what to do.
    case 'not_installed':
    case 'timeout_ai':
    case 'invalid_output':
    // Desktop app: an AI started on an API key instead of your login, so the request was stopped.
    case 'paid_key_refused':
      return err.message
    case 'network':
      return 'Couldn’t reach the AI. Check your internet connection, then try again.'
    default:
      return 'The answer was interrupted. Retry when you are ready.'
  }
}
