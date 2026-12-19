// Desktop only: the "AI & tasks" panel (button bottom right).
//  - Your AIs: install / sign in / test each AI in one click (a PowerShell window does the setup).
//  - Who does what: pick which AI handles each task (explanations, quizzes, visuals, ...).
// No API keys anywhere: every AI runs on the account you sign in to on this PC.
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { BackupResult, DesktopBridge, DesktopStatus, ProviderConfig, ProviderId, ProviderInfo, ProviderStatus, UpdateState } from '../platform/desktop.ts'
import type { TaskName } from '../platform/types.ts'
import { useApp } from '../lib/appContext.ts'
import { useModal } from '../lib/useModal.ts'
import { button, input, primaryButton } from './Layout.tsx'

type Tab = 'ais' | 'tasks' | 'backup' | 'updates'
const TABS: Tab[] = ['ais', 'tasks', 'backup', 'updates']

const PRESETS: Array<{ label: string; hint: string; routes: Record<TaskName, ProviderId> }> = [
  {
    label: 'Claude + Gemini visuals',
    hint: 'Claude teaches, Gemini animates',
    routes: { explain: 'claude', chat: 'claude', check: 'claude', organize: 'claude', read: 'claude', visuals: 'gemini' },
  },
  {
    label: 'Mix the best of each',
    hint: 'Claude explains, ChatGPT quizzes, Gemini reads pictures and animates',
    routes: { explain: 'claude', chat: 'claude', check: 'codex', organize: 'claude', read: 'gemini', visuals: 'gemini' },
  },
  {
    label: 'Everything on Claude',
    hint: 'One subscription for all',
    routes: { explain: 'claude', chat: 'claude', check: 'claude', organize: 'claude', read: 'claude', visuals: 'claude' },
  },
  {
    label: 'Free & offline',
    hint: 'A local model for everything (slower, simpler answers)',
    routes: { explain: 'ollama', chat: 'ollama', check: 'ollama', organize: 'ollama', read: 'ollama', visuals: 'ollama' },
  },
]

function stateOf(p: ProviderInfo, s: ProviderStatus | undefined): { tone: 'ok' | 'warn' | 'off'; label: string } {
  if (!s) return { tone: 'off', label: 'Checking…' }
  if (!s.found) return { tone: 'off', label: 'Not installed' }
  if (p.kind === 'http' && !s.running) return { tone: 'warn', label: 'Installed · not running' }
  if (!s.ready) return { tone: 'warn', label: s.note || 'Needs setup' }
  if (s.verified) return { tone: 'ok', label: 'Connected' }
  return { tone: 'warn', label: p.kind === 'http' ? 'Ready · press Test' : 'Installed · sign in, then Test' }
}

function Dot({ tone }: { tone: 'ok' | 'warn' | 'off' | null }) {
  const c = tone == null ? 'bg-slate-400' : tone === 'ok' ? 'bg-emerald-400' : tone === 'warn' ? 'bg-amber-400' : 'bg-red-400'
  return <span className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${c}`} aria-hidden />
}

function ProviderCard({
  bridge,
  info,
  status,
  cfg,
  usedFor,
  onChanged,
}: {
  bridge: DesktopBridge
  info: ProviderInfo
  status: ProviderStatus | undefined
  cfg: ProviderConfig
  usedFor: string[]
  onChanged: (opts?: { poll?: boolean }) => void
}) {
  const st = stateOf(info, status)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [commands, setCommands] = useState<string[]>([])
  const [copied, setCopied] = useState(false)
  const [testing, setTesting] = useState(false)
  const [adv, setAdv] = useState(false)
  const [command, setCommand] = useState(cfg.command ?? '')
  const [model, setModel] = useState(cfg.model ?? '')
  const [args, setArgs] = useState(JSON.stringify(cfg.args ?? []))
  const [url, setUrl] = useState(cfg.url ?? '')
  const [safeMode, setSafeMode] = useState(cfg.safeMode !== false)
  const [allowRemote, setAllowRemote] = useState(cfg.allowRemote === true)
  const jobRef = useRef<string | null>(null)

  const setup = async (step: 'install' | 'login') => {
    const r = await bridge.ai.setup(info.id, step)
    const cmds = r.commands ?? []
    setCommands(cmds)
    setMsg(
      r.opened
        ? {
            ok: true,
            text:
              step === 'install'
                ? 'A PowerShell window should open and install it. When it says Done, press “Sign in”.'
                : `A PowerShell window should open. ${info.loginNote ?? ''} When it says Done, press Test.`,
          }
        : { ok: false, text: 'Couldn’t open a PowerShell window here. Copy the commands below into PowerShell instead.' },
    )
    onChanged({ poll: true })
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(commands.join('\r\n'))
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }

  const test = async () => {
    setTesting(true)
    setMsg({ ok: true, text: 'Asking…' })
    const id = crypto.randomUUID()
    jobRef.current = id
    try {
      const r = await bridge.ai.test(id, info.id, (ev) => ev.text && setMsg({ ok: true, text: ev.text }))
      setMsg({ ok: true, text: r.text })
    } catch (e) {
      setMsg({ ok: false, text: (e as { message?: string }).message ?? String(e) })
    } finally {
      jobRef.current = null
      setTesting(false)
      onChanged()
    }
  }

  const save = async () => {
    const patch: ProviderConfig = { command: command.trim() || undefined }
    if (info.id !== 'claude') patch.model = model.trim()
    if (info.id === 'gemini') {
      try {
        const a = JSON.parse(args)
        if (!Array.isArray(a) || !a.every((x) => typeof x === 'string')) throw new Error()
        patch.args = a
        patch.safeMode = safeMode
      } catch {
        setMsg({ ok: false, text: 'Arguments must be a JSON list, like ["-p", "{prompt}"].' })
        return
      }
    }
    if (info.id === 'ollama') {
      patch.url = url.trim() || undefined
      patch.allowRemote = allowRemote
    }
    try {
      await bridge.ai.saveSettings({ providers: { [info.id]: patch } })
    } catch (e) {
      setMsg({ ok: false, text: (e as { message?: string }).message ?? 'Couldn’t save that setting.' })
      return
    }
    setMsg({ ok: true, text: 'Saved.' })
    onChanged()
  }

  const imageNote = info.images === true ? 'Can read page pictures' : info.images === 'model' ? 'Reads pictures with a vision model' : 'Text only'

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Dot tone={status ? st.tone : null} />
        <span className="text-base font-semibold">{info.name}</span>
        <span className="text-xs text-slate-400">· {info.via}</span>
        <span
          className={`ms-auto rounded-full px-2 py-0.5 text-xs ${
            st.tone === 'ok' ? 'bg-emerald-500/15 text-emerald-300' : st.tone === 'warn' ? 'bg-amber-500/15 text-amber-200' : 'bg-red-500/15 text-red-300'
          }`}
        >
          {st.label}
        </span>
      </div>
      <p className="mt-1 text-xs text-slate-400">
        Uses {info.plan}. {imageNote}.
        {usedFor.length > 0 && <> Doing: <span className="text-slate-200">{usedFor.join(', ')}</span>.</>}
      </p>

      <div className="mt-3 flex flex-wrap gap-2">
        {!status?.found ? (
          <button type="button" className={primaryButton} onClick={() => void setup('install')}>
            Install
          </button>
        ) : (
          <button type="button" className={st.tone === 'ok' ? button : primaryButton} onClick={() => void setup('login')}>
            {info.kind === 'http' ? 'Download model' : st.tone === 'ok' ? 'Sign in again' : 'Sign in'}
          </button>
        )}
        <button type="button" className={button} disabled={testing || !status?.found} onClick={() => void test()}>
          {testing ? 'Testing…' : 'Test'}
        </button>
        {testing && (
          <button type="button" className={button} onClick={() => jobRef.current && bridge.ai.cancel(jobRef.current)}>
            Stop
          </button>
        )}
        <button type="button" className={`${button} ms-auto`} onClick={() => setAdv((a) => !a)} aria-expanded={adv}>
          Advanced
        </button>
      </div>

      {msg && (
        <p
          className={`mt-3 whitespace-pre-wrap rounded-md p-2 text-xs ${msg.ok ? 'bg-slate-950 text-slate-200' : 'bg-red-500/10 text-red-300'}`}
          dir="auto"
        >
          {msg.text}
        </p>
      )}

      {commands.length > 0 && (
        <div className="mt-2 rounded-md border border-slate-800 bg-slate-950 p-2 text-xs">
          <div className="mb-1 flex items-center gap-2 text-slate-400">
            <span className="flex-1">No window? Paste these into PowerShell:</span>
            <button type="button" className="text-indigo-300 hover:underline" onClick={() => void copy()}>
              {copied ? 'Copied ✓' : 'Copy commands'}
            </button>
          </div>
          <pre className="overflow-x-auto whitespace-pre-wrap font-mono text-slate-200">{commands.join('\n')}</pre>
        </div>
      )}

      {adv && (
        <div className="mt-3 grid gap-2 border-t border-slate-800 pt-3 text-xs">
          {status?.path && <p className="break-all text-slate-400">Found: {status.path}{status.version ? ` · ${status.version}` : ''}</p>}
          <label className="flex items-center gap-2">
            <span className="w-20 shrink-0">Command</span>
            <input className={`${input} flex-1`} value={command} onChange={(e) => setCommand(e.target.value)} placeholder="name or full path" />
          </label>
          {info.id !== 'claude' && (
            <label className="flex items-center gap-2">
              <span className="w-20 shrink-0">Model</span>
              <input
                className={`${input} flex-1`}
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder={info.id === 'ollama' ? 'e.g. gemma3:4b, qwen2.5vl:7b' : 'leave empty for the default'}
                list={info.id === 'ollama' ? 'ollama-models' : undefined}
              />
              {info.id === 'ollama' && (
                <datalist id="ollama-models">
                  {(status?.models ?? []).map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
              )}
            </label>
          )}
          {info.id === 'gemini' && (
            <label className="flex items-center gap-2">
              <span className="w-20 shrink-0">Arguments</span>
              <input className={`${input} flex-1 font-mono`} value={args} onChange={(e) => setArgs(e.target.value)} />
            </label>
          )}
          {info.id === 'gemini' && (
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-0.5" checked={safeMode} onChange={(e) => setSafeMode(e.target.checked)} />
              <span>
                Safe mode: run in Antigravity’s sandbox with no slash commands (recommended). Turn off only if your agy
                version fails with it.
              </span>
            </label>
          )}
          {info.id === 'ollama' && (
            <label className="flex items-center gap-2">
              <span className="w-20 shrink-0">Server</span>
              <input className={`${input} flex-1`} value={url} onChange={(e) => setUrl(e.target.value)} />
            </label>
          )}
          {info.id === 'ollama' && (
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-0.5" checked={allowRemote} onChange={(e) => setAllowRemote(e.target.checked)} />
              <span>
                Allow a server on another computer (advanced). Off: only this PC (localhost, 127.0.0.1, [::1]).
                {allowRemote && (
                  <span role="alert" className="mt-1 block text-amber-200">
                    Warning: your questions and page images will be sent to that computer. Turn this on only for a
                    server you run and trust.
                  </span>
                )}
              </span>
            </label>
          )}
          {info.id === 'claude' && <p className="text-slate-400">Models: quick → haiku, normal → sonnet, “Go deeper” → opus.</p>}
          <div>
            <button type="button" className={button} onClick={() => void save()}>
              Save
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

type FullUpdateState = UpdateState & { current?: string; supported?: boolean; reason?: string | null }

/** Keeps the update state in sync with the main process. */
function useUpdates(bridge: DesktopBridge): [FullUpdateState | null, (patch: FullUpdateState) => void] {
  const [u, setU] = useState<FullUpdateState | null>(null)
  useEffect(() => {
    let live = true
    bridge.updates
      .state()
      .then((s) => live && setU(s))
      .catch(() => {})
    const off = bridge.updates.onChange((s) => setU((prev) => ({ ...prev, ...s })))
    return () => {
      live = false
      off()
    }
  }, [bridge])
  return [u, (patch) => setU((prev) => ({ ...prev, ...patch }))]
}

type BackupState = { busy: '' | 'export' | 'import'; result: BackupResult | null; kind: 'export' | 'import' | null }

const mbText = (b?: number) => (b == null ? '' : b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`)
const plural = (n: number | undefined, one: string) => `${n ?? 0} ${one}${n === 1 ? '' : 's'}`

export function BackupPanel({ bridge }: { bridge: DesktopBridge }) {
  const [st, setSt] = useState<BackupState>({ busy: '', result: null, kind: null })
  const run = async (kind: 'export' | 'import') => {
    setSt({ busy: kind, result: null, kind })
    let result: BackupResult
    try {
      result = await (kind === 'export' ? bridge.backup.export() : bridge.backup.import())
    } catch (e) {
      result = { error: String((e as Error)?.message ?? e) }
    }
    setSt({ busy: '', result: result.canceled ? null : result, kind })
  }
  const r = st.result
  return (
    <div className="grid max-w-xl gap-4">
      <p className="text-slate-300">
        Save all your courses, notes, progress and PDFs in one <span className="font-mono text-xs">.studydesk</span> file. Keep it somewhere safe, or use it
        to move StudyDesk to another PC.
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={primaryButton} disabled={!!st.busy} onClick={() => void run('export')}>
          {st.busy === 'export' ? 'Saving backup…' : 'Save a backup…'}
        </button>
        <button type="button" className={button} disabled={!!st.busy} onClick={() => void run('import')}>
          {st.busy === 'import' ? 'Restoring…' : 'Restore from a backup…'}
        </button>
      </div>
      <div aria-live="polite">
        {st.busy && <p className="text-slate-400">This can take a minute with many PDFs. Keep StudyDesk open.</p>}
        {r?.error && (
          <p role="alert" className="rounded-md bg-red-500/10 p-3 text-red-300">
            {r.error}
          </p>
        )}
        {r && !r.error && st.kind === 'export' && (
          <div className="rounded-md bg-emerald-500/10 p-3 text-emerald-200">
            Saved {plural(r.courses, 'course')} and {plural(r.files, 'file')} ({mbText(r.bytes)}).
            <div className="mt-1 break-all text-xs text-emerald-300/80">{r.path}</div>
          </div>
        )}
        {r && !r.error && st.kind === 'import' && (
          <div className="flex items-center gap-3 rounded-md bg-emerald-500/10 p-3 text-emerald-200">
            <span className="flex-1">
              Restored {plural(r.courses, 'course')} and {plural(r.files, 'file')}.
              {r.replaced ? ` ${plural(r.replaced, 'item')} on this PC ${r.replaced === 1 ? 'was' : 'were'} replaced; the old version is in the backups folder.` : ''} Reload to
              see them.
            </span>
            <button type="button" className={primaryButton} onClick={() => location.reload()}>
              Reload
            </button>
          </div>
        )}
      </div>
      <p className="text-xs text-slate-400">
        Restoring adds what is in the backup and keeps everything else. Your AI choices are not part of the backup.
      </p>
    </div>
  )
}

function UpdatesPanel({ bridge, u, merge }: { bridge: DesktopBridge; u: FullUpdateState | null; merge: (p: FullUpdateState) => void }) {
  if (!u) return <p className="text-slate-400">Checking…</p>
  const busy = u.phase === 'checking' || u.phase === 'downloading'
  return (
    <div className="grid max-w-xl gap-4">
      <div className="flex items-center gap-3">
        <img src="./icon.png" alt="" className="h-12 w-12 rounded-xl" />
        <div>
          <div className="text-base font-semibold">StudyDesk {u.current}</div>
          <div className="text-xs text-slate-400">
            {u.checkedAt ? `Last checked ${new Date(u.checkedAt).toLocaleTimeString()}` : 'Updates come from GitHub Releases.'}
          </div>
        </div>
      </div>

      {!u.supported && <p className="rounded-md bg-amber-500/10 p-3 text-amber-200">{u.reason}</p>}

      {u.supported && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
          {u.phase === 'idle' && <p>Press the button to look for a newer version.</p>}
          {u.phase === 'checking' && <p className="text-slate-300">Looking for updates…</p>}
          {u.phase === 'latest' && <p className="text-emerald-300">You have the latest version.</p>}
          {u.phase === 'available' && (
            <p>
              <span className="font-semibold text-slate-50">Version {u.version}</span> is available.
            </p>
          )}
          {u.phase === 'downloading' && (
            <div>
              <p className="mb-2">Downloading version {u.version}… {u.percent}%</p>
              <div className="h-2 overflow-hidden rounded-full bg-slate-800" role="progressbar" aria-valuenow={u.percent} aria-valuemin={0} aria-valuemax={100}>
                <div className="h-full rounded-full bg-indigo-400 transition-[width]" style={{ width: `${u.percent}%` }} />
              </div>
            </div>
          )}
          {u.phase === 'ready' && (
            <p>
              Version <span className="font-semibold text-slate-50">{u.version}</span> is downloaded. Restart to install it (takes a few seconds), or
              it installs the next time you close StudyDesk.
            </p>
          )}
          {u.phase === 'error' && <p className="text-red-300">{u.error}</p>}

          {u.notes && (u.phase === 'available' || u.phase === 'ready' || u.phase === 'downloading') && (
            <details className="mt-3 text-xs text-slate-300">
              <summary className="cursor-pointer text-slate-400">What’s new</summary>
              <p className="mt-2 whitespace-pre-wrap">{u.notes}</p>
            </details>
          )}

          <div className="mt-4 flex flex-wrap gap-2">
            {u.phase === 'available' && (
              <button type="button" className={primaryButton} onClick={() => void bridge.updates.download().then(merge)}>
                Download update
              </button>
            )}
            {u.phase === 'ready' && (
              <button type="button" className={primaryButton} onClick={() => void bridge.updates.install()}>
                Restart &amp; install
              </button>
            )}
            {u.phase !== 'ready' && (
              <button type="button" className={u.phase === 'available' ? button : primaryButton} disabled={busy} onClick={() => void bridge.updates.check().then(merge)}>
                Check for updates
              </button>
            )}
          </div>
        </div>
      )}
      <p className="text-xs text-slate-400">Your courses, notes and AI settings are kept when you update.</p>
    </div>
  )
}

export function AiSettings({ bridge }: { bridge: DesktopBridge }) {
  const { platform } = useApp()
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<Tab>('ais')
  const dialogRef = useRef<HTMLDivElement>(null)
  useModal(dialogRef, open, () => setOpen(false))
  // Left/Right/Home/End move between the tabs (the usual tab-list keys).
  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const order = TABS
    const i = order.indexOf(tab)
    const next =
      e.key === 'ArrowRight' ? order[(i + 1) % order.length]
      : e.key === 'ArrowLeft' ? order[(i + order.length - 1) % order.length]
      : e.key === 'Home' ? order[0]
      : e.key === 'End' ? order[order.length - 1]
      : null
    if (!next) return
    e.preventDefault()
    setTab(next)
    document.getElementById(`ai-tab-${next}`)?.focus()
  }
  const [st, setSt] = useState<DesktopStatus | null>(null)
  const pollUntil = useRef(0)
  const [upd, mergeUpd] = useUpdates(bridge)
  const updateWaiting = upd?.phase === 'available' || upd?.phase === 'ready'

  const refresh = useCallback(async (force = false) => {
    try {
      setSt(await bridge.ai.status(force))
    } catch {
      // keep the last status
    }
  }, [bridge])

  useEffect(() => {
    void refresh()
  }, [refresh])

  // After Install / Sign in, keep checking for a few minutes so the card turns green on its own.
  useEffect(() => {
    if (!open) return
    const t = setInterval(() => {
      if (Date.now() < pollUntil.current) void refresh(true)
    }, 5000)
    return () => clearInterval(t)
  }, [open, refresh])

  const onChanged = (o?: { poll?: boolean }) => {
    if (o?.poll) pollUntil.current = Date.now() + 5 * 60 * 1000
    void refresh(true)
  }

  const setRoute = async (task: TaskName, id: ProviderId) => {
    await bridge.ai.saveSettings({ routes: { [task]: id } })
    void refresh()
  }
  const applyPreset = async (routes: Record<TaskName, ProviderId>) => {
    await bridge.ai.saveSettings({ routes })
    void refresh()
  }

  const ready = (id: ProviderId) => !!st?.status[id]?.ready
  const routedIds = st ? [...new Set(Object.values(st.settings.routes))] : []
  const overall: 'ok' | 'warn' | 'off' | null = !st
    ? null
    : routedIds.every(ready)
      ? 'ok'
      : routedIds.some(ready)
        ? 'warn'
        : 'off'
  // The tutor decides on/off when the app starts; offer a reload once an AI is set up.
  const needsReload = !platform.capabilities.sample.available && !!st && Object.values(st.status).some((s) => s.ready)

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="fixed bottom-4 right-4 z-40 inline-flex items-center gap-2 rounded-full border border-slate-700 bg-slate-900/90 px-3 py-1.5 text-xs font-medium text-slate-100 shadow-lg hover:bg-slate-800"
        title="AI & tasks: choose and connect your AIs, and get app updates"
      >
        <Dot tone={overall} /> AI &amp; tasks
        {updateWaiting && (
          <span className="ms-1 rounded-full bg-indigo-500 px-1.5 py-0.5 text-[10px] font-semibold text-white" title="An update is available">
            Update
          </span>
        )}
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={() => setOpen(false)}>
          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="ai-settings-title"
            aria-describedby="ai-settings-desc"
            className="flex max-h-[90vh] w-[860px] max-w-full flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-950 text-sm text-slate-100 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3 border-b border-slate-800 px-5 py-4">
              <div className="min-w-0 flex-1">
                <h2 id="ai-settings-title" className="text-lg font-semibold">AI &amp; tasks</h2>
                <p id="ai-settings-desc" className="text-xs text-slate-400">No API keys: each AI runs on the account you sign in to on this PC.</p>
              </div>
              <button type="button" className={button} onClick={() => void refresh(true)}>
                Check again
              </button>
              <button type="button" className={button} onClick={() => setOpen(false)} autoFocus>
                Close
              </button>
            </div>

            <div className="flex gap-1 border-b border-slate-800 px-5" role="tablist" aria-label="Sections" onKeyDown={onTabKey}>
              {(
                [
                  ['ais', 'Your AIs'],
                  ['tasks', 'Who does what'],
                  ['backup', 'Backup'],
                  ['updates', updateWaiting ? 'Updates •' : 'Updates'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  id={`ai-tab-${id}`}
                  aria-selected={tab === id}
                  aria-controls="ai-tab-panel"
                  tabIndex={tab === id ? 0 : -1}
                  onClick={() => setTab(id)}
                  className={`-mb-px border-b-2 px-3 py-2 text-sm ${tab === id ? 'border-indigo-400 text-slate-50' : 'border-transparent text-slate-400 hover:text-slate-200'}`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div id="ai-tab-panel" role="tabpanel" aria-labelledby={`ai-tab-${tab}`} className="min-h-0 flex-1 overflow-y-auto p-5">
              {needsReload && (
                <div className="mb-4 flex items-center gap-3 rounded-lg bg-emerald-500/10 p-3 text-emerald-200">
                  <span className="flex-1">An AI is connected. Reload StudyDesk to turn the tutor on.</span>
                  <button type="button" className={primaryButton} onClick={() => location.reload()}>
                    Reload
                  </button>
                </div>
              )}

              {tab === 'backup' && <BackupPanel bridge={bridge} />}

              {tab === 'updates' && <UpdatesPanel bridge={bridge} u={upd} merge={mergeUpd} />}

              {!st && (tab === 'ais' || tab === 'tasks') && <p className="text-slate-400">Checking your AIs…</p>}

              {st && tab === 'ais' && (
                <div className="grid gap-3 md:grid-cols-2">
                  {st.providers.map((p) => (
                    <ProviderCard
                      key={`${p.id}:${JSON.stringify(st.settings.providers[p.id])}`}
                      bridge={bridge}
                      info={p}
                      status={st.status[p.id]}
                      cfg={st.settings.providers[p.id] ?? {}}
                      usedFor={st.tasks.filter((t) => st.settings.routes[t.id] === p.id).map((t) => t.label)}
                      onChanged={onChanged}
                    />
                  ))}
                </div>
              )}

              {st && tab === 'tasks' && (
                <div className="grid gap-5">
                  <div>
                    <h3 className="mb-2 text-sm font-semibold">Quick setups</h3>
                    <div className="flex flex-wrap gap-2">
                      {PRESETS.map((pr) => (
                        <button key={pr.label} type="button" className={button} title={pr.hint} onClick={() => void applyPreset(pr.routes)}>
                          {pr.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <table className="w-full text-left">
                    <thead className="text-xs text-slate-400">
                      <tr>
                        <th className="pb-2 font-medium">Task</th>
                        <th className="pb-2 font-medium">AI</th>
                      </tr>
                    </thead>
                    <tbody>
                      {st.tasks.map((t) => {
                        const id = st.settings.routes[t.id]
                        const info = st.providers.find((p) => p.id === id)
                        const noImages = t.id === 'read' && info?.images === false
                        return (
                          <tr key={t.id} className="border-t border-slate-800 align-top">
                            <td className="py-3 pe-4">
                              <div className="font-medium">{t.label}</div>
                              <div className="text-xs text-slate-400">{t.hint}</div>
                            </td>
                            <td className="py-3">
                              <div className="flex items-center gap-2">
                                <Dot tone={ready(id) ? (st.status[id]?.verified ? 'ok' : 'warn') : 'off'} />
                                <select
                                  className={`${input} min-w-48`}
                                  value={id}
                                  onChange={(e) => void setRoute(t.id, e.target.value as ProviderId)}
                                  aria-label={`AI for ${t.label}`}
                                >
                                  {st.providers.map((p) => (
                                    <option key={p.id} value={p.id}>
                                      {p.name}
                                      {ready(p.id) ? '' : ' (not set up)'}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              {!ready(id) && (
                                <button type="button" className="mt-1 text-xs text-indigo-300 hover:underline" onClick={() => setTab('ais')}>
                                  Set up {info?.name} →
                                </button>
                              )}
                              {noImages && <p className="mt-1 text-xs text-amber-200">This AI can’t see pictures.</p>}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                  <p className="text-xs text-slate-400">Changes apply to the next request, no restart needed.</p>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 border-t border-slate-800 px-5 py-3 text-xs text-slate-400">
              <span className="flex-1">
                Your courses and files stay on this PC.
                {st?.cache && st.cache.entries > 0 && (
                  <>
                    {' '}
                    Saved answers: {st.cache.entries} ({(st.cache.bytes / 1024 / 1024).toFixed(1)} MB), reused instantly.{' '}
                    <button
                      type="button"
                      className="text-indigo-300 hover:underline"
                      onClick={() => void bridge.ai.clearCache().then(() => refresh(true))}
                    >
                      Clear
                    </button>
                  </>
                )}
              </span>
              <button type="button" className={button} onClick={() => void bridge.openDataFolder()}>
                Open data folder
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
