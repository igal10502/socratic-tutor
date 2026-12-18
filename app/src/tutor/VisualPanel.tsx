// "Animate it": Gemini turns Claude's explanation into an animated, step-by-step visual.
// Desktop app only (platform.visuals). The visual is plain HTML that runs in a locked
// iframe: no network, no access to the app, scripts only inside its own frame.
import { useEffect, useRef, useState } from 'react'
import { button, input, primaryButton } from '../components/Layout.tsx'
import { useApp } from '../lib/appContext.ts'
import { useModal } from '../lib/useModal.ts'
import { describeError, toPlatformError } from '../platform/errors.ts'

function hash(s: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0') + s.length.toString(16)
}

interface Props {
  title: string
  /** Claude's finished explanation. */
  explanation: string
}

type State =
  | { s: 'idle' }
  | { s: 'working'; seconds: number }
  | { s: 'done'; html: string; url: string | null }
  | { s: 'error'; message: string }

export function VisualPanel({ title, explanation }: Props) {
  const { platform } = useApp()
  const visuals = platform.visuals
  const key = `visual_${hash(title + '\n' + explanation)}`
  const [state, setState] = useState<State>({ s: 'idle' })
  const [focus, setFocus] = useState('')
  const [big, setBig] = useState(false)
  const bigRef = useRef<HTMLDivElement>(null)
  const showBig = big && state.s === 'done'
  useModal(bigRef, showBig, () => setBig(false))
  const ctl = useRef<AbortController | null>(null)

  // A visual made earlier for this same explanation comes back without a new call.
  useEffect(() => {
    let live = true
    setState({ s: 'idle' })
    platform.store
      .get(key)
      .then((doc) => {
        if (live && doc && typeof doc.html === 'string') setState({ s: 'done', html: doc.html, url: null })
      })
      .catch(() => {})
    return () => {
      live = false
      ctl.current?.abort()
    }
  }, [key, platform.store])

  // Each visual is served from its own app://visual/ URL (strict CSP, no network).
  const doneHtml = state.s === 'done' && !state.url ? state.html : null
  useEffect(() => {
    if (!doneHtml || !visuals) return
    let live = true
    visuals
      .host(doneHtml)
      .then((url) => live && setState((st) => (st.s === 'done' && st.html === doneHtml ? { ...st, url } : st)))
      .catch(() => live && setState({ s: 'error', message: 'Couldn’t show the visual. Make a new one.' }))
    return () => {
      live = false
    }
  }, [doneHtml, visuals])

  if (!visuals) return null

  const generate = async () => {
    ctl.current?.abort()
    const c = new AbortController()
    ctl.current = c
    setState({ s: 'working', seconds: 0 })
    try {
      const { html } = await visuals.generate(
        { title, explanation, extra: focus.trim() || undefined },
        { signal: c.signal, onProgress: (p) => setState({ s: 'working', seconds: p.seconds }) },
      )
      setState({ s: 'done', html, url: null })
      platform.store.put(key, { html, title, at: Date.now() }).catch(() => {})
    } catch (e) {
      const err = toPlatformError(e)
      if (err.code === 'cancelled') return setState({ s: 'idle' })
      const msg =
        err.code === 'not_installed' || err.code === 'session_expired' || err.code === 'rate_limited' || err.code === 'invalid_output'
          ? err.message
          : describeError(err) || err.message
      setState({ s: 'error', message: msg })
    }
  }

  const frame = (h: number | string) =>
    state.s === 'done' &&
    state.url && (
      <iframe
        title={`Animated visual: ${title}`}
        sandbox="allow-scripts"
        src={state.url}
        className="w-full rounded-md border border-slate-200 bg-[#060913] dark:border-slate-800"
        style={{ height: h }}
      />
    )

  return (
    <section aria-label="Animated visual" className="mt-4 border-t border-slate-200 pt-3 dark:border-slate-800">
      <div className="mb-2 flex items-center gap-2">
        <h4 className="text-sm font-semibold">Animated visual</h4>
        <span className="text-xs text-slate-500">by Gemini</span>
      </div>

      {state.s !== 'working' && (
        <div className="flex flex-wrap items-center gap-2">
          <input
            className={`${input} min-w-0 flex-1`}
            placeholder="Optional: what should it show? (e.g. “the queue at each step”)"
            value={focus}
            onChange={(e) => setFocus(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void generate()}
            dir="auto"
          />
          <button type="button" className={state.s === 'done' ? button : primaryButton} onClick={() => void generate()}>
            {state.s === 'done' ? 'Make a new one' : 'Animate it'}
          </button>
        </div>
      )}

      {state.s === 'working' && (
        <div className="flex items-center gap-3 text-sm text-slate-500" role="status">
          <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-indigo-500" />
          <span className="flex-1">
            Gemini is drawing it… <span className="tabular-nums">{state.seconds} s</span>
            {state.seconds > 40 && <span className="ms-1">(animations can take a minute or two)</span>}
          </span>
          <button type="button" className={button} onClick={() => ctl.current?.abort()}>
            Stop
          </button>
        </div>
      )}

      {state.s === 'error' && (
        <div role="alert" className="mt-2 rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-500/10 dark:text-red-300">
          {state.message}
        </div>
      )}

      {state.s === 'done' && (
        <div className="mt-3">
          {frame(360)}
          <div className="mt-2 flex gap-2">
            <button type="button" className={button} onClick={() => setBig(true)}>
              Full screen
            </button>
          </div>
        </div>
      )}

      {showBig && (
        <div
          ref={bigRef}
          className="fixed inset-0 z-50 flex flex-col bg-black/85 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby={title ? 'visual-big-title' : undefined}
          aria-label={title ? undefined : 'Animated visual, full screen'}
        >
          <div className="mb-2 flex items-center justify-between text-slate-100">
            <span id="visual-big-title" className="text-sm font-semibold" dir="auto">
              {title}
            </span>
            <button type="button" className={button} onClick={() => setBig(false)} autoFocus>
              Close
            </button>
          </div>
          <div className="min-h-0 flex-1">{frame('100%')}</div>
        </div>
      )}
    </section>
  )
}
