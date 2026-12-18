// Hooks behind the tutor pane: the per-page vision pass (call a, cached in the store
// so each page costs one call, ever), explanations (call c) and the selection chat
// (call f). Every call starts from a click; none retries by itself.
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useApp } from '../lib/appContext.ts'
import type { Course, Skill } from '../lib/model.ts'
import { actionFor, describeError, toPlatformError } from '../platform/errors.ts'
import type { ChatTurn, PlatformError } from '../platform/types.ts'
import { isTextless, pageAndCropJpeg, pageJpeg, pageText } from '../pdf/render.ts'
import { rememberedPageText, rememberPageText } from '../search/docIndex.ts'
import {
  chatCall,
  explainCall,
  PROMPT_VERSION,
  validateVision,
  visionCall,
  type CourseContext,
  type ExplainAngle,
  type ExplainTarget,
  type PageContext,
  type VisionResult,
} from './calls.ts'
import { skillsForPage } from './skills.ts'

export interface StudyDoc {
  /** Cache key: the saved doc id, or `local:<name>` for an unsaved PDF. */
  key: string
  /** Saved document id (results are stored), or null. */
  docId: string | null
  name: string
  pdf: PDFDocumentProxy
  course: Course | null
  skills: Skill[]
}

export function courseContext(doc: StudyDoc, page: number): CourseContext {
  const levels = doc.docId ? skillsForPage(doc.skills, doc.docId, page).map((s) => ({ name: s.name, level: s.level })) : []
  return {
    name: doc.course?.name ?? doc.name,
    mode: doc.course?.mode ?? 'course',
    teachingLanguage: doc.course?.teachingLanguage ?? 'auto',
    levels,
  }
}

/** The page's text layer, or for a scanned page the text Claude read from it (F-22). */
export async function readablePageText(doc: StudyDoc, page: number, vision?: VisionResult | null): Promise<string> {
  const text = await pageText(doc.pdf, page).catch(() => '')
  if (!isTextless(text)) return text
  return vision?.ocrText || rememberedPageText(doc.key, page) || text
}

export async function pageContext(doc: StudyDoc, page: number, vision: VisionResult | null): Promise<PageContext> {
  const text = await readablePageText(doc, page, vision)
  return { docName: doc.name, page, pageCount: doc.pdf.numPages, text, vision }
}

/** One line of copy plus what the UI should offer, for any tutor failure. */
export interface Failure {
  code: string
  message: string
  action: ReturnType<typeof actionFor>
  partial?: string
}

export function failure(e: unknown): Failure {
  const err: PlatformError = toPlatformError(e)
  return { code: err.code, message: describeError(err), action: actionFor(err), partial: err.text }
}

// ---------- a: vision pass ----------

/** Results this page load has seen: VisionResult, or null for "no stored result". */
const visionCache = new Map<string, VisionResult | null>()

export type VisionStatus = 'loading' | 'none' | 'running' | 'ready' | 'error'

export interface Vision {
  status: VisionStatus
  result: VisionResult | null
  error: Failure | null
  /** Run call (a) for the current page (explicit user action). Resolves to the result or null. */
  run(signal?: AbortSignal): Promise<VisionResult | null>
}

export function useVision(doc: StudyDoc, page: number): Vision {
  const { repo, tutor } = useApp()
  const key = `${doc.key}:${page}`
  const initial = useCallback(
    (k: string) => {
      if (visionCache.has(k)) {
        const r = visionCache.get(k) ?? null
        return { key: k, status: (r ? 'ready' : 'none') as VisionStatus, result: r, error: null as Failure | null }
      }
      return { key: k, status: (doc.docId ? 'loading' : 'none') as VisionStatus, result: null, error: null as Failure | null }
    },
    [doc.docId],
  )
  const [st, setSt] = useState(() => initial(key))
  if (st.key !== key) setSt(initial(key))

  // Read the stored result for this page (one read per page per load).
  useEffect(() => {
    if (st.key !== key || st.status !== 'loading' || !doc.docId) return
    let alive = true
    repo.getPage(doc.docId, page).then(
      (rec) => {
        const result = rec && rec.promptVersion === PROMPT_VERSION.vision ? validateVision(rec.vision) : null
        if (result?.ocrText) rememberPageText(doc.key, page, result.ocrText)
        visionCache.set(key, result)
        if (alive) setSt({ key, status: result ? 'ready' : 'none', result, error: null })
      },
      () => alive && setSt({ key, status: 'none', result: null, error: null }),
    )
    return () => {
      alive = false
    }
  }, [key, st.key, st.status, doc.docId, doc.key, page, repo])

  const run = useCallback(
    async (signal?: AbortSignal) => {
      const k = key
      setSt({ key: k, status: 'running', result: null, error: null })
      try {
        if (!tutor.canSendImages()) {
          throw { code: 'images_unavailable', message: 'images are off' } satisfies PlatformError
        }
        const [ctx, image] = await Promise.all([pageContext(doc, page, null), pageJpeg(doc.pdf, page)])
        const raw = await tutor.runJson(visionCall(courseContext(doc, page), ctx), { images: [image], signal })
        const result = validateVision(raw)
        if (!result) throw { code: 'invalid_json', message: 'vision reply had the wrong shape' } satisfies PlatformError
        if (result.ocrText) rememberPageText(doc.key, page, result.ocrText)
        visionCache.set(k, result)
        if (doc.docId) {
          await repo
            .savePage({ docId: doc.docId, n: page, vision: result, promptVersion: PROMPT_VERSION.vision })
            .catch(() => undefined) // still usable this session; it just isn't stored
        }
        setSt((s) => (s.key === k ? { key: k, status: 'ready', result, error: null } : s))
        return result
      } catch (e) {
        const f = failure(e)
        setSt((s) => (s.key === k ? { key: k, status: f.action === 'idle' ? 'none' : 'error', result: null, error: f.action === 'idle' ? null : f } : s))
        return null
      }
    },
    [key, doc, page, repo, tutor],
  )

  return { status: st.key === key ? st.status : 'loading', result: st.key === key ? st.result : null, error: st.error, run }
}

// ---------- c: explanations ----------

export interface ExplainRequest {
  target: ExplainTarget
  page: number
  deeper?: boolean
  angle?: ExplainAngle
  regenerate?: boolean
}

export interface ExplainRun {
  request: ExplainRequest | null
  status: 'idle' | 'looking' | 'thinking' | 'streaming' | 'done' | 'interrupted' | 'error'
  text: string
  truncated: boolean
  error: Failure | null
}

export interface Explain extends ExplainRun {
  start(req: ExplainRequest): void
  stop(): void
}

const IDLE: ExplainRun = { request: null, status: 'idle', text: '', truncated: false, error: null }
/** Thrown when Stop lands between steps (e.g. while the page image renders). */
const CANCELLED: PlatformError = { code: 'cancelled', message: 'cancelled' }

export function useExplain(doc: StudyDoc, vision: Vision, visionPage: number): Explain {
  const { tutor } = useApp()
  const [run, setRun] = useState<ExplainRun>(IDLE)
  const ctl = useRef<AbortController | null>(null)
  useEffect(() => () => ctl.current?.abort(), [])

  const start = useCallback(
    (req: ExplainRequest) => {
      ctl.current?.abort()
      const c = new AbortController()
      ctl.current = c
      const set = (patch: Partial<ExplainRun>) => {
        if (ctl.current === c) setRun((r) => ({ ...r, ...patch }))
      }
      setRun({ ...IDLE, request: req, status: 'thinking' })
      void (async () => {
        try {
          const withImages = tutor.canSendImages()
          // The vision pass runs lazily, the first time a page is explained (SPEC.md 5),
          // alongside the explanation rather than before it: the explanation sees the
          // page image itself. Stop cancels both.
          const v = req.page === visionPage ? vision.result : null
          if (!v && withImages && (req.target.kind === 'page' || req.target.kind === 'selection') && req.page === visionPage && (vision.status === 'none' || vision.status === 'error')) {
            void vision.run(c.signal)
          }
          const ctx = await pageContext(doc, req.page, v)
          const images = !withImages
            ? []
            : req.target.kind === 'figure' || req.target.kind === 'region'
              ? await pageAndCropJpeg(doc.pdf, req.page, req.target.kind === 'figure' ? req.target.figure.bbox : req.target.bbox)
              : [await pageJpeg(doc.pdf, req.page)]
          if (c.signal.aborted) throw CANCELLED
          const spec = explainCall(courseContext(doc, req.page), ctx, req.target, {
            deeper: req.deeper,
            angle: req.angle,
            regenerate: req.regenerate,
            withImages,
          })
          const r = await tutor.run(spec, {
            images,
            signal: c.signal,
            onText: (text) => set({ status: 'streaming', text }),
          })
          set({ status: 'done', text: r.text, truncated: r.truncated })
        } catch (e) {
          const f = failure(e)
          if (f.action === 'idle') set({ ...IDLE, request: null }) // cancelled: back to idle, silently
          else if (f.action === 'clear') set({ status: 'error', text: '', error: f }) // refused: withdraw the partial
          else if (f.action === 'interrupted') set({ status: 'interrupted', text: f.partial ?? '', error: f })
          else set({ status: 'error', text: f.partial ?? '', error: f })
        }
      })()
    },
    [doc, tutor, vision, visionPage],
  )

  const stop = useCallback(() => ctl.current?.abort(), [])
  return { ...run, start, stop }
}

// ---------- f: ask about a selection ----------

export interface ChatMessage extends ChatTurn {
  interrupted?: boolean
}

export interface Chat {
  selection: string
  page: number | null
  messages: ChatMessage[]
  busy: boolean
  streaming: string
  error: Failure | null
  begin(selection: string, page: number): void
  send(text: string): void
  stop(): void
  reset(): void
}

export function useChat(doc: StudyDoc, vision: Vision, visionPage: number): Chat {
  const { tutor } = useApp()
  const [selection, setSelection] = useState('')
  const [page, setPage] = useState<number | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [busy, setBusy] = useState(false)
  const [streaming, setStreaming] = useState('')
  const [error, setError] = useState<Failure | null>(null)
  const ctl = useRef<AbortController | null>(null)
  useEffect(() => () => ctl.current?.abort(), [])

  const begin = useCallback((sel: string, p: number) => {
    ctl.current?.abort()
    setSelection(sel)
    setPage(p)
    setMessages([])
    setStreaming('')
    setError(null)
  }, [])

  const send = useCallback(
    (text: string) => {
      const message = text.trim()
      if (!message || busy || page === null) return
      const history = messages.map(({ role, content }) => ({ role, content }))
      setMessages((m) => [...m, { role: 'user', content: message }])
      setBusy(true)
      setError(null)
      setStreaming('')
      const c = new AbortController()
      ctl.current = c
      void (async () => {
        try {
          const ctx = await pageContext(doc, page, page === visionPage ? vision.result : null)
          const r = await tutor.run(chatCall(courseContext(doc, page), ctx, selection, history, message), {
            signal: c.signal,
            onText: setStreaming,
          })
          setMessages((m) => [...m, { role: 'assistant', content: r.text }])
        } catch (e) {
          const f = failure(e)
          if (f.action === 'interrupted' && f.partial) {
            setMessages((m) => [...m, { role: 'assistant', content: f.partial!, interrupted: true }])
          }
          if (f.action !== 'idle') setError(f)
        } finally {
          setStreaming('')
          setBusy(false)
        }
      })()
    },
    [busy, page, messages, doc, visionPage, vision.result, tutor, selection],
  )

  return {
    selection,
    page,
    messages,
    busy,
    streaming,
    error,
    begin,
    send,
    stop: () => ctl.current?.abort(),
    reset: () => {
      ctl.current?.abort()
      setPage(null)
      setSelection('')
      setMessages([])
      setError(null)
    },
  }
}
