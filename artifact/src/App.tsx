import { useEffect, useRef, useState } from 'react'
import { actionFor, describeError, toPlatformError } from './platform/errors.ts'
import type { DevPlatform } from './platform/devPlatform.ts'
import { DEV_SETTINGS_KEY, readDevSettings } from './platform/devPlatform.ts'
import type { CapabilityName, Platform } from './platform/types.ts'
import { SKILL_TEXT } from './tutor/skill.ts'

const CAPS: CapabilityName[] = ['sample', 'images', 'db', 'assets', 'user']

// Codes the dev panel can force, to exercise the error UI (A-03).
const FORCEABLE = [
  'not_granted',
  'sampling_disabled',
  'images_unavailable',
  'rate_limited',
  'invalid_json',
  'refused',
  'upstream_error',
]

/** Phase A0 shell: shows which platform answered and what it can do. A1 replaces it. */
export default function App({ platform }: { platform: Platform }) {
  return (
    <div className="mx-auto max-w-3xl p-6 text-[15px] leading-relaxed">
      <header className="mb-6 flex items-baseline justify-between gap-4">
        <h1 className="text-2xl font-semibold">StudyDesk</h1>
        <p className="text-sm opacity-70">Tutor uses your Claude plan</p>
      </header>
      <p className="mb-4">
        Artifact Edition, phase A0. Running on the <strong>{platform.kind === 'claude' ? 'claude.ai' : 'dev mock'}</strong>{' '}
        platform. The library and reader arrive in A1.
      </p>
      <section aria-labelledby="caps" className="mb-6">
        <h2 id="caps" className="mb-2 font-semibold">
          Capabilities
        </h2>
        <ul className="space-y-1">
          {CAPS.map((c) => {
            const s = platform.capabilities[c]
            return (
              <li key={c} data-testid={`cap-${c}`}>
                <span className="inline-block w-20 font-mono">{c}</span>
                {s.available ? <span>available</span> : <span>unavailable: {s.reason}</span>}
              </li>
            )
          })}
        </ul>
      </section>
      <p className="mb-6 text-sm opacity-70">Tutor prompt loaded: {SKILL_TEXT.length.toLocaleString()} characters.</p>
      {platform.kind === 'dev' && <DevPanel platform={platform as DevPlatform} />}
    </div>
  )
}

function DevPanel({ platform }: { platform: DevPlatform }) {
  const [force, setForce] = useState('')
  const [out, setOut] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const ctl = useRef<AbortController | null>(null)
  const [off, setOff] = useState<CapabilityName[]>(() => readDevSettings().unavailable ?? [])

  useEffect(() => () => ctl.current?.abort(), [])

  async function ask() {
    ctl.current = new AbortController()
    platform.dev.failNext(force || null, force === 'rate_limited' ? { reason: 'usage_limit' } : undefined)
    setBusy(true)
    setNote('')
    setOut('Thinking…')
    try {
      await platform.ask('Explain round robin.', { signal: ctl.current.signal, onText: setOut, cache: false })
    } catch (e) {
      const err = toPlatformError(e)
      const action = actionFor(err)
      setOut(action === 'clear' ? '' : (err.text ?? ''))
      setNote(action === 'idle' ? '' : `${err.code} → ${action}: ${describeError(err)}`)
    } finally {
      setBusy(false)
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
    <section aria-labelledby="dev" className="rounded border border-dashed p-4">
      <h2 id="dev" className="mb-2 font-semibold">
        Dev panel (mock only)
      </h2>
      <fieldset className="mb-3">
        <legend className="text-sm">Report as unavailable (reload to apply)</legend>
        {CAPS.map((c) => (
          <label key={c} className="mr-3 text-sm">
            <input type="checkbox" checked={off.includes(c)} onChange={() => toggle(c)} /> {c}
          </label>
        ))}
      </fieldset>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <label className="text-sm">
          Next call fails with{' '}
          <select value={force} onChange={(e) => setForce(e.target.value)} className="border">
            <option value="">(no error)</option>
            {FORCEABLE.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <button type="button" className="rounded border px-3 py-1" onClick={ask} disabled={busy}>
          Test ask
        </button>
        <button type="button" className="rounded border px-3 py-1" onClick={() => ctl.current?.abort()} disabled={!busy}>
          Stop
        </button>
      </div>
      {note && (
        <p role="status" className="mb-2 text-sm">
          {note}
        </p>
      )}
      <pre className="whitespace-pre-wrap text-sm" data-testid="dev-out">
        {out}
      </pre>
    </section>
  )
}
