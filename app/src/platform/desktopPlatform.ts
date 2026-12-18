// The desktop app's Platform: your data in local files; every AI call goes to the AI
// the user picked for its task (Claude, Gemini, ChatGPT or a local model; electron/ai.cjs).
// No API keys.
import type { DesktopBridge } from './desktop.ts'
import { toPlatformError } from './errors.ts'
import { assertKind, guardedStore } from './store.ts'
import { DESKTOP_FILE_LIMITS, type AskInput, type AskOptions, type AskResult, type CapabilityName, type CapabilityState, type Platform, type PlatformError } from './types.ts'


const EXT: Record<string, string> = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' }

const newId = () => crypto.randomUUID()

/** Pull the JSON value out of a reply, tolerating a code fence or a stray sentence. */
export function parseJsonReply(text: string): unknown {
  const t = text.trim()
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(t)
  const body = fence ? fence[1].trim() : t
  try {
    return JSON.parse(body)
  } catch {
    // fall through
  }
  const starts = [body.indexOf('{'), body.indexOf('[')].filter((i) => i >= 0)
  if (starts.length) {
    const s = Math.min(...starts)
    const close = body[s] === '{' ? '}' : ']'
    const e = body.lastIndexOf(close)
    if (e > s) {
      try {
        return JSON.parse(body.slice(s, e + 1))
      } catch {
        // fall through
      }
    }
  }
  throw { code: 'invalid_json', message: 'The answer was not valid JSON' } satisfies PlatformError
}

export async function createDesktopPlatform(bridge: DesktopBridge): Promise<Platform> {
  const st = await bridge.ai.status().catch(() => null)
  const on: CapabilityState = { available: true }
  // The tutor is on when at least one AI is set up; each task then goes to the AI picked for it.
  const anyReady = !!st && Object.values(st.status).some((s) => s.ready)
  const claudeFound = anyReady
  const capabilities: Record<CapabilityName, CapabilityState> = {
    sample: anyReady
      ? on
      : { available: false, reason: 'No AI is connected yet, so the tutor is off. Open AI & tasks (bottom right) to install and sign in to one.' },
    images: anyReady ? on : { available: false, reason: 'The tutor is off until an AI is connected.' },
    db: on,
    assets: on,
    user: on,
  }

  async function ask(input: AskInput, o: AskOptions | undefined, json: boolean): Promise<AskResult> {
    if (!claudeFound) throw { code: 'unavailable', message: 'No AI is connected' } satisfies PlatformError
    if (o?.signal?.aborted) throw { code: 'cancelled', message: 'cancelled' } satisfies PlatformError
    const id = newId()
    const onAbort = () => bridge.ai.cancel(id)
    o?.signal?.addEventListener('abort', onAbort, { once: true })
    try {
      const images = o?.images?.length
        ? await Promise.all(o.images.map(async (b) => ({ bytes: new Uint8Array(await b.arrayBuffer()), ext: EXT[b.type] ?? '.png' })))
        : undefined
      return await bridge.ai.ask(id, input, { task: o?.task, tier: o?.tier, json, images, effort: o?.effort, cache: o?.cache }, (ev) => {
        if (ev.type === 'text' && ev.text != null && !json) o?.onText?.(ev.text)
      })
    } catch (e) {
      throw toPlatformError(e)
    } finally {
      o?.signal?.removeEventListener('abort', onAbort)
    }
  }

  return {
    kind: 'desktop',
    fileLimits: DESKTOP_FILE_LIMITS,
    capabilities,
    ask: (input, o) => ask(input, o, false),
    askJson: async (input, o) => parseJsonReply((await ask(input, o, true)).text),
    limits: async () => ({
      maxPromptBytes: 600_000,
      images: claudeFound
        ? { maxCount: 4, maxInputBytes: 20 * 1024 * 1024, mediaTypes: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'] }
        : null,
    }),
    store: guardedStore({
      get: (key) => bridge.store.get(key),
      put: (key, doc) => bridge.store.put(key, doc),
      delete: (key) => bridge.store.delete(key),
      list: (kind, prefix) => {
        assertKind(kind)
        return bridge.store.list(kind, prefix)
      },
    }),
    files: {
      upload: async (file) => {
        if (file.size > DESKTOP_FILE_LIMITS.pdfBytes) {
          throw { code: 'too_large', message: 'Files are limited to 200 MB each' } satisfies PlatformError
        }
        return bridge.files.upload(await file.arrayBuffer(), file.type || 'application/pdf')
      },
      load: (id) => bridge.files.load(id),
      delete: (id) => bridge.files.delete(id),
    },
    userId: () => 'local',
    visuals: {
      host: (html) => bridge.ai.host(html),
      generate: async (req, opts) => {
        const id = newId()
        const onAbort = () => bridge.ai.cancel(id)
        opts?.signal?.addEventListener('abort', onAbort, { once: true })
        try {
          return await bridge.ai.visual(id, req, (ev) => {
            if (ev.type === 'progress') opts?.onProgress?.({ seconds: ev.seconds ?? 0, bytes: ev.bytes ?? 0 })
          })
        } catch (e) {
          throw toPlatformError(e)
        } finally {
          opts?.signal?.removeEventListener('abort', onAbort)
        }
      },
    },
  }
}
