import { useEffect, useState } from 'react'
import { api, type Health } from './lib/api'

type State =
  | { kind: 'loading' }
  | { kind: 'ok'; health: Health }
  | { kind: 'error'; message: string }

function Row({ label, value, good }: { label: string; value: string; good: boolean }) {
  return (
    <div className="flex items-center justify-between gap-4 py-2">
      <dt className="text-slate-600 dark:text-slate-400">{label}</dt>
      <dd className="flex items-center gap-2 font-medium">
        <span
          aria-hidden
          className={`inline-block h-2 w-2 rounded-full ${good ? 'bg-emerald-500' : 'bg-amber-500'}`}
        />
        {value}
      </dd>
    </div>
  )
}

export default function App() {
  const [state, setState] = useState<State>({ kind: 'loading' })

  useEffect(() => {
    const ctrl = new AbortController()
    api
      .health(ctrl.signal)
      .then((health) => setState({ kind: 'ok', health }))
      .catch((err: unknown) => {
        if (!ctrl.signal.aborted) setState({ kind: 'error', message: String(err) })
      })
    return () => ctrl.abort()
  }, [])

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <header className="border-b border-slate-200 px-6 py-4 dark:border-slate-800">
        <h1 className="text-lg font-semibold tracking-tight">StudyDesk</h1>
      </header>
      <main className="mx-auto max-w-xl px-6 py-10 text-[15px]">
        <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="mb-4 text-base font-semibold">Backend status</h2>
          {state.kind === 'loading' && <p>Checking /health…</p>}
          {state.kind === 'error' && (
            <p role="alert" className="text-red-600 dark:text-red-400">
              Backend unreachable: {state.message}
            </p>
          )}
          {state.kind === 'ok' && (
            <dl className="divide-y divide-slate-100 dark:divide-slate-800" data-testid="health">
              <Row label="API" value={`${state.health.status} (v${state.health.version})`} good />
              <Row
                label="SQLite"
                value={`${state.health.db.sqlite_version}${state.health.db.fts5 ? ' + FTS5' : ''}`}
                good={state.health.db.ok && state.health.db.fts5}
              />
              <Row
                label="Tutor prompt"
                value={state.health.tutor_prompt_loaded ? 'loaded' : 'missing'}
                good={state.health.tutor_prompt_loaded}
              />
              <Row
                label="Claude API key"
                value={state.health.api_key_configured ? 'configured' : 'not set (.env)'}
                good={state.health.api_key_configured}
              />
              <Row label="Model" value={state.health.model} good />
            </dl>
          )}
        </section>
      </main>
    </div>
  )
}
