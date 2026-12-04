// Dev mock only (A-03): switch capabilities off and force the next tutor call to
// fail with any error code, to exercise every unavailable and error state.
import { useEffect, useRef, useState } from 'react'
import { actionFor, describeError, toPlatformError } from '../platform/errors.ts'
import { DEV_SETTINGS_KEY, readDevSettings, type DevPlatform } from '../platform/devPlatform.ts'
import type { CapabilityName } from '../platform/types.ts'
import { button } from './Layout.tsx'

const CAPS: CapabilityName[] = ['sample', 'images', 'db', 'assets', 'user']
const FORCEABLE = [
  'not_granted',
  'sampling_disabled',
  'not_declared',
  'capability_disabled',
  'images_unavailable',
  'rate_limited',
  'session_expired',
  'invalid_json',
  'refused',
  'empty_completion',
  'prompt_too_large',
  'upstream_error',
]

export function DevPanel({ platform }: { platform: DevPlatform }) {
  const [open, setOpen] = useState(false)
  const [force, setForce] = useState('')
  const [out, setOut] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const ctl = useRef<AbortController | null>(null)
  const [off, setOff] = useState<CapabilityName[]>(() => readDevSettings().unavailable ?? [])

  useEffect(() => () => ctl.current?.abort(), [])

  async function ask() {
    ctl.current = new AbortController()
    setBusy(true)
    setNote('')
    setOut('Thinking…')
    try {
      await platform.ask('Explain round robin.', { signal: ctl.current.signal, onText: setOut, cache: false })
    } catch (e) {
      const err = toPlatformError(e)
      const action = actionFor(err)
      setOut(action === 'clear' ? '' : (err.text ?? ''))
      setNote(action === 'idle' ? 'Stopped.' : `${err.code} → ${action}: ${describeError(err)}`)
    } finally {
      setBusy(false)
      setForce('') // the armed failure is one-shot
    }
  }

  function toggle(c: CapabilityName) {
    const next = off.includes(c) ? off.filter((x) => x !== c) : [...off, c]
    setOff(next)
    try {
      localStorage.setItem(DEV_SETTINGS_KEY, JSON.stringify({ ...readDevSettings(), unavailable: next }))
    } catch {
      // localStorage may be blocked; the toggle then only lasts until reload.
    }
  }

  return (
    <div className="fixed end-3 bottom-3 z-40 max-w-sm text-sm">
      {!open ? (
        <button type="button" className={`${button} shadow`} onClick={() => setOpen(true)}>
          Dev mock
        </button>
      ) : (
        <section aria-labelledby="dev-title" className="rounded-xl border border-dashed border-slate-400 bg-white p-4 shadow-lg dark:bg-slate-900">
          <div className="mb-2 flex items-center justify-between">
            <h2 id="dev-title" className="font-semibold">
              Dev panel (mock only)
            </h2>
            <button type="button" className={button} onClick={() => setOpen(false)} aria-label="Close dev panel">
              ×
            </button>
          </div>
          <fieldset className="mb-3">
            <legend className="mb-1">Report as unavailable (reload to apply)</legend>
            {CAPS.map((c) => (
              <label key={c} className="me-3 inline-flex items-center gap-1">
                <input type="checkbox" checked={off.includes(c)} onChange={() => toggle(c)} /> {c}
              </label>
            ))}
          </fieldset>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <label>
              Next call fails with{' '}
              <select
                value={force}
                onChange={(e) => {
                  // Arms the next call the app makes (any tutor button, or Test ask).
                  const code = e.target.value
                  setForce(code)
                  platform.dev.failNext(code || null, code === 'rate_limited' ? { reason: 'usage_limit' } : undefined)
                }}
                className="border"
              >
                <option value="">(no error)</option>
                {FORCEABLE.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
            <button type="button" className={button} onClick={ask} disabled={busy}>
              Test ask
            </button>
            <button type="button" className={button} onClick={() => ctl.current?.abort()} disabled={!busy}>
              Stop
            </button>
          </div>
          {note && <p role="status">{note}</p>}
          <pre className="max-h-40 overflow-auto whitespace-pre-wrap" data-testid="dev-out">
            {out}
          </pre>
        </section>
      )}
    </div>
  )
}
