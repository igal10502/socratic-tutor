// Desktop only: a small "AI" button (bottom right) that shows whether Claude Code and
// the Antigravity CLI were found, lets you test each one and change their commands.
import { useEffect, useState } from 'react'
import type { DesktopBridge, DesktopCliStatus, DesktopSettings } from '../platform/desktop.ts'
import { button, input, primaryButton } from './Layout.tsx'

type Status = { claude: DesktopCliStatus; gemini: DesktopCliStatus; settings: DesktopSettings }

function Dot({ ok }: { ok: boolean | null }) {
  const c = ok == null ? 'bg-slate-400' : ok ? 'bg-emerald-400' : 'bg-red-400'
  return <span className={`inline-block h-2.5 w-2.5 rounded-full ${c}`} aria-hidden />
}

export function AiSettings({ bridge }: { bridge: DesktopBridge }) {
  const [open, setOpen] = useState(false)
  const [st, setSt] = useState<Status | null>(null)
  const [claudeCmd, setClaudeCmd] = useState('')
  const [geminiCmd, setGeminiCmd] = useState('')
  const [geminiArgs, setGeminiArgs] = useState('')
  const [test, setTest] = useState<{ who: string; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const refresh = async () => {
    const s = await bridge.ai.status()
    setSt(s)
    setClaudeCmd(s.settings.claude.command)
    setGeminiCmd(s.settings.gemini.command)
    setGeminiArgs(JSON.stringify(s.settings.gemini.args))
  }
  useEffect(() => {
    void refresh()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const save = async () => {
    let args: string[]
    try {
      args = JSON.parse(geminiArgs)
      if (!Array.isArray(args) || !args.every((a) => typeof a === 'string')) throw new Error()
    } catch {
      setTest({ who: 'Settings', text: 'Gemini arguments must be a JSON list, like ["-p", "{prompt}"].' })
      return
    }
    await bridge.ai.saveSettings({
      claude: { ...st!.settings.claude, command: claudeCmd.trim() || 'claude' },
      gemini: { ...st!.settings.gemini, command: geminiCmd.trim() || 'agy', args },
    })
    setTest({ who: 'Settings', text: 'Saved. Restart StudyDesk so the tutor picks up the change.' })
    await refresh()
  }

  const tryClaude = async () => {
    setBusy(true)
    setTest({ who: 'Claude', text: '…' })
    try {
      const r = await bridge.ai.ask(crypto.randomUUID(), 'In one short sentence, say hello to a student.', { tier: 'quick' }, (ev) => {
        if (ev.text) setTest({ who: 'Claude', text: ev.text })
      })
      setTest({ who: 'Claude', text: r.text })
    } catch (e) {
      setTest({ who: 'Claude', text: `Failed: ${(e as { message?: string }).message ?? String(e)}` })
    } finally {
      setBusy(false)
    }
  }

  const tryGemini = async () => {
    setBusy(true)
    setTest({ who: 'Gemini', text: 'Drawing a test animation…' })
    try {
      const r = await bridge.ai.visual(crypto.randomUUID(), {
        title: 'Test',
        explanation: 'A ball moves from left to right in 3 steps: start, middle, end.',
      })
      setTest({ who: 'Gemini', text: `Works. It sent back a ${Math.round(r.html.length / 1024)} KB animation.` })
    } catch (e) {
      setTest({ who: 'Gemini', text: `Failed: ${(e as { message?: string }).message ?? String(e)}` })
    } finally {
      setBusy(false)
    }
  }

  const allOk = st ? st.claude.found && st.gemini.found : null

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="fixed bottom-4 right-4 z-40 inline-flex items-center gap-2 rounded-full border border-slate-700 bg-slate-900/90 px-3 py-1.5 text-xs font-medium text-slate-100 shadow-lg hover:bg-slate-800"
        title="AI connections"
      >
        <Dot ok={allOk} /> AI
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="AI connections"
          className="fixed bottom-14 right-4 z-40 w-[26rem] max-w-[calc(100vw-2rem)] rounded-xl border border-slate-700 bg-slate-950/95 p-4 text-sm text-slate-100 shadow-2xl"
        >
          <h2 className="mb-1 text-base font-semibold">AI connections</h2>
          <p className="mb-3 text-xs text-slate-400">
            No API keys. StudyDesk runs the AI tools you are signed in to on this PC. Claude writes the explanations; Gemini draws the
            animations.
          </p>

          <div className="mb-3 rounded-lg border border-slate-800 p-3">
            <div className="mb-2 flex items-center gap-2">
              <Dot ok={st ? st.claude.found : null} />
              <span className="font-medium">Claude · Claude Code CLI</span>
            </div>
            <p className="mb-2 break-all text-xs text-slate-400">
              {st?.claude.found ? `${st.claude.version || 'found'} · ${st.claude.path}` : 'Not found. Install Claude Code, then run "claude" once to sign in.'}
            </p>
            <label className="mb-2 flex items-center gap-2 text-xs">
              Command
              <input className={`${input} flex-1`} value={claudeCmd} onChange={(e) => setClaudeCmd(e.target.value)} />
            </label>
            <button type="button" className={button} disabled={busy || !st?.claude.found} onClick={() => void tryClaude()}>
              Test Claude
            </button>
          </div>

          <div className="mb-3 rounded-lg border border-slate-800 p-3">
            <div className="mb-2 flex items-center gap-2">
              <Dot ok={st ? st.gemini.found : null} />
              <span className="font-medium">Gemini · Antigravity CLI</span>
            </div>
            <p className="mb-2 break-all text-xs text-slate-400">
              {st?.gemini.found ? `${st.gemini.version || 'found'} · ${st.gemini.path}` : 'Not found. Install the Antigravity CLI, then run "agy login".'}
            </p>
            <label className="mb-2 flex items-center gap-2 text-xs">
              Command
              <input className={`${input} flex-1`} value={geminiCmd} onChange={(e) => setGeminiCmd(e.target.value)} />
            </label>
            <label className="mb-2 flex items-center gap-2 text-xs">
              Arguments
              <input className={`${input} flex-1 font-mono`} value={geminiArgs} onChange={(e) => setGeminiArgs(e.target.value)} />
            </label>
            <button type="button" className={button} disabled={busy || !st?.gemini.found} onClick={() => void tryGemini()}>
              Test Gemini
            </button>
          </div>

          {test && (
            <p className="mb-3 whitespace-pre-wrap rounded-md bg-slate-900 p-2 text-xs" dir="auto">
              <strong>{test.who}:</strong> {test.text}
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            <button type="button" className={primaryButton} onClick={() => void save()}>
              Save
            </button>
            <button type="button" className={button} onClick={() => void refresh()}>
              Check again
            </button>
            <button type="button" className={button} onClick={() => void bridge.openDataFolder()}>
              Open data folder
            </button>
          </div>
        </div>
      )}
    </>
  )
}
