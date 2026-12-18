import { createClaudePlatform } from './claudePlatform.ts'
import { createDesktopPlatform } from './desktopPlatform.ts'
import { createDevPlatform, readDevSettings } from './devPlatform.ts'
import type { Platform } from './types.ts'

export type * from './types.ts'

/**
 * Pick the platform once at startup. On claude.ai `window.claude` exists before any
 * page script runs, so its absence means local `npm run dev` or tests: use the mock.
 * On claude.ai a capability that resolves to null shows its "unavailable" state;
 * we never fall back to the mock there.
 */
export async function createPlatform(): Promise<Platform> {
  // The Electron app exposes window.studydesk (electron/preload.cjs).
  if (typeof window !== 'undefined' && window.studydesk) return createDesktopPlatform(window.studydesk)
  const runtime = typeof window !== 'undefined' ? window.claude : undefined
  if (runtime && typeof runtime.use === 'function') return createClaudePlatform(runtime)
  return createDevPlatform(readDevSettings())
}
