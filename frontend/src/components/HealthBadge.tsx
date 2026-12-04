import { useEffect, useState } from 'react'
import { api, type Health } from '../lib/api'

/** Compact backend status (Phase 0 /health) shown in the library footer. */
export function HealthBadge() {
  const [health, setHealth] = useState<Health | null>(null)
  const [error, setError] = useState(false)

  useEffect(() => {
    const ctrl = new AbortController()
    api
      .health(ctrl.signal)
      .then(setHealth)
      .catch(() => !ctrl.signal.aborted && setError(true))
    return () => ctrl.abort()
  }, [])

  if (error)
    return (
      <p role="alert" className="text-sm text-red-600 dark:text-red-400">
        Backend unreachable: start it with <code>make dev</code>.
      </p>
    )
  if (!health) return <p className="text-sm text-slate-500">Checking backend…</p>
  return (
    <p className="text-sm text-slate-500" data-testid="health">
      API {health.status} · SQLite {health.db.sqlite_version}
      {health.db.fts5 ? ' + FTS5' : ''} · tutor prompt {health.tutor_prompt_loaded ? 'loaded' : 'missing'} ·{' '}
      {health.api_key_configured ? (
        <span>Claude API key set ({health.model})</span>
      ) : (
        <span className="text-amber-600 dark:text-amber-400">no Claude API key (reader works offline)</span>
      )}
    </p>
  )
}
