// One step-through trace at a time (F-24, F-37): a single call from a click; the
// player then runs on the returned steps with no further calls.
import { useCallback, useEffect, useRef, useState } from 'react'
import { useApp } from '../lib/appContext.ts'
import { pageAndCropJpeg, pageJpeg } from '../pdf/render.ts'
import type { PlatformError } from '../platform/types.ts'
import { traceCall, type TraceTarget } from './calls.ts'
import { validateTrace, type Trace } from './tracer.ts'
import { courseContext, failure, pageContext, type Failure, type StudyDoc, type Vision } from './useStudy.ts'

export interface TraceRun {
  status: 'idle' | 'loading' | 'ready' | 'error'
  /** Changes with every new trace (the player starts over). */
  id: number
  target: TraceTarget | null
  page: number
  trace: Trace | null
  error: Failure | null
  /** For a figure trace: the cropped figure, to highlight each step's region on. */
  figureUrl: string | null
  start(target: TraceTarget, page: number): void
  stop(): void
}

export function useTrace(doc: StudyDoc, vision: Vision, visionPage: number): TraceRun {
  const { tutor } = useApp()
  const [st, setSt] = useState<Omit<TraceRun, 'start' | 'stop'>>({ status: 'idle', id: 0, target: null, page: 0, trace: null, error: null, figureUrl: null })
  const ctl = useRef<AbortController | null>(null)
  useEffect(() => () => ctl.current?.abort(), [])
  useEffect(() => () => void (st.figureUrl && URL.revokeObjectURL(st.figureUrl)), [st.figureUrl])

  const start = useCallback(
    (target: TraceTarget, page: number) => {
      ctl.current?.abort()
      const c = new AbortController()
      ctl.current = c
      setSt((s) => ({ status: 'loading', id: s.id, target, page, trace: null, error: null, figureUrl: null }))
      void (async () => {
        try {
          const withImages = tutor.canSendImages()
          const ctx = await pageContext(doc, page, page === visionPage ? vision.result : null)
          const images = !withImages ? [] : target.kind === 'figure' ? await pageAndCropJpeg(doc.pdf, page, target.figure.bbox) : [await pageJpeg(doc.pdf, page)]
          if (c.signal.aborted) throw { code: 'cancelled', message: 'cancelled' } satisfies PlatformError
          const raw = await tutor.runJson(traceCall(courseContext(doc, page), ctx, target, withImages), { images, signal: c.signal })
          const trace = validateTrace(raw)
          if (!trace) throw { code: 'invalid_json', message: 'trace reply had the wrong shape' } satisfies PlatformError
          const figureUrl = target.kind === 'figure' && images[1] ? URL.createObjectURL(images[1]) : null
          if (ctl.current === c) setSt((s) => ({ status: 'ready', id: s.id + 1, target, page, trace, error: null, figureUrl }))
        } catch (e) {
          const f = failure(e)
          if (ctl.current !== c) return
          setSt((s) => (f.action === 'idle' ? { ...s, status: 'idle', target: null } : { ...s, status: 'error', error: f }))
        }
      })()
    },
    [doc, tutor, vision.result, visionPage],
  )

  const stop = useCallback(() => ctl.current?.abort(), [])
  return { ...st, start, stop }
}
