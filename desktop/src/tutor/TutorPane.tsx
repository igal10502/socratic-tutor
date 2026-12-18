// The tutor pane (right of the reader): Explain (page, selection, figure), Ask (a
// chat about a selection) and Check (phase A3). Every call starts from a click and
// can be stopped; every error code has its message and its next step (SPEC.md 4.1).
import { useEffect, useState } from 'react'
import { button, primaryButton } from '../components/Layout.tsx'
import { Markdown } from '../components/Markdown.tsx'
import { useApp } from '../lib/appContext.ts'
import type { ExplainAngle, ExplainTarget, Figure } from './calls.ts'
import { CheckTab } from './CheckTab.tsx'
import type { Check } from './useCheck.ts'
import { Tracer } from './Tracer.tsx'
import type { TraceRun } from './useTrace.ts'
import { useTutorState } from './client.ts'
import { VisualPanel } from './VisualPanel.tsx'
import type { Chat, Explain, Failure, Vision } from './useStudy.ts'

export type TutorTab = 'explain' | 'ask' | 'check' | 'steps'

const KIND_LABEL: Record<Figure['kind'], string> = {
  diagram: 'Diagram',
  chart: 'Chart',
  table: 'Table',
  formula: 'Formula',
  code: 'Code',
  photo: 'Picture',
  other: 'Figure',
}

function FailureLine({ f, onRetry, retryLabel = 'Try again' }: { f: Failure; onRetry?: () => void; retryLabel?: string }) {
  const offerRetry = onRetry && (f.action === 'try-again' || f.action === 'interrupted' || f.action === 'retry-later' || f.action === 'text-only' || f.action === 'clear')
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-500/10 dark:text-red-300">
      <span className="min-w-0 flex-1">{f.message}</span>
      {offerRetry && (
        <button type="button" className={button} onClick={onRetry}>
          {f.action === 'interrupted' ? 'Retry' : retryLabel}
        </button>
      )}
    </div>
  )
}

function Thinking({ label, onStop }: { label: string; onStop: () => void }) {
  // Seconds since the call started: long thinking shouldn't look stuck.
  const [start] = useState(() => Date.now())
  const [now, setNow] = useState(start)
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  const secs = Math.round((now - start) / 1000)
  return (
    <div className="flex items-center gap-3 text-sm text-slate-500" role="status">
      <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-indigo-500" />
      <span className="flex-1">
        {label}
        {secs >= 2 && <span className="ms-1 tabular-nums">{secs} s</span>}
      </span>
      <button type="button" className={button} onClick={onStop}>
        Stop
      </button>
    </div>
  )
}

interface Props {
  /** Width in px (set by the divider). */
  /** Pixels, or null to fill the space (the phone layout). */
  width: number | null
  page: number
  tab: TutorTab
  onTab: (t: TutorTab) => void
  explain: Explain
  vision: Vision
  chat: Chat
  /** The text currently selected on the page, if any. */
  getSelection: () => string
  onCite: (page: number) => void
  pageHref: (page: number) => string
  onShowFigures: () => void
  check: Check
  onExplainMissed: (t: ExplainTarget) => void
  trace: TraceRun
}

export function TutorPane(p: Props) {
  const { tutor } = useApp()
  const t = useTutorState(tutor)

  return (
    <aside
      aria-label="Tutor"
      style={p.width === null ? undefined : { width: p.width }}
      className={`flex flex-col bg-white dark:bg-slate-900 ${p.width === null ? 'min-w-0 flex-1' : 'shrink-0 border-s border-slate-200 dark:border-slate-800'}`}
    >
      <div role="tablist" className="flex border-b border-slate-200 text-sm dark:border-slate-800">
        {(['explain', 'ask', 'check', 'steps'] as const).map((k) => (
          <button
            key={k}
            role="tab"
            type="button"
            aria-selected={p.tab === k}
            onClick={() => p.onTab(k)}
            className={`flex-1 px-3 py-2 capitalize ${
              p.tab === k ? 'border-b-2 border-indigo-500 font-medium' : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            {k}
          </button>
        ))}
      </div>
      {!t.hidden && (
        <div className="flex items-center justify-end gap-2 border-b border-slate-200 px-3 py-1.5 text-xs text-slate-500 dark:border-slate-800">
          <span id="speed-label">Answers:</span>
          <div role="radiogroup" aria-labelledby="speed-label" className="flex overflow-hidden rounded-md border border-slate-300 dark:border-slate-700">
            {(['fast', 'thorough'] as const).map((s) => (
              <button
                key={s}
                type="button"
                role="radio"
                aria-checked={t.speed === s}
                onClick={() => tutor.setSpeed(s)}
                title={s === 'fast' ? 'Claude thinks less first: answers start sooner' : 'Claude thinks longer first: slower, more careful'}
                className={`px-2 py-0.5 capitalize ${t.speed === s ? 'bg-indigo-600 text-white' : 'hover:bg-slate-100 dark:hover:bg-slate-800'}`}
              >
                {s}
              </button>
            ))}
          </div>
        </div>
      )}
      {t.hidden ? (
        <p className="p-4 text-sm text-slate-600 dark:text-slate-300" role="status">
          {t.hidden}
        </p>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {t.textOnly && (
            <p className="mb-3 rounded-md bg-amber-50 px-3 py-1.5 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">{t.textOnly}</p>
          )}
          {p.tab === 'explain' && <ExplainTab {...p} />}
          {p.tab === 'ask' && <AskTab {...p} />}
          {p.tab === 'check' && <CheckTab check={p.check} onCite={p.onCite} pageHref={p.pageHref} onExplainMissed={p.onExplainMissed} />}
          {p.tab === 'steps' && <StepsTab {...p} />}
        </div>
      )}
    </aside>
  )
}

function ExplainTab({ page, explain, vision, getSelection, onCite, pageHref, onShowFigures, onTab, trace }: Props) {
  const [note, setNote] = useState<string | null>(null)
  const busy = explain.status === 'looking' || explain.status === 'thinking' || explain.status === 'streaming'
  const req = explain.request
  const again = (extra: { deeper?: boolean; regenerate?: boolean; angle?: ExplainAngle }) => req && explain.start({ ...req, ...extra })

  const title =
    req?.target.kind === 'figure'
      ? `${KIND_LABEL[req.target.figure.kind]} on p.${req.page}${req.target.figure.caption ? `: ${req.target.figure.caption}` : ''}`
      : req?.target.kind === 'selection'
        ? `Selection on p.${req.page}`
        : req?.target.kind === 'region'
          ? `Boxed area on p.${req.page}`
        : req
          ? `Page ${req.page}`
          : null

  // F-19 keyboard commands (not while typing).
  const onKey = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('textarea, input, select') || e.ctrlKey || e.metaKey || e.altKey || busy) return
    const act: Record<string, (() => void) | undefined> = {
      p: () => explain.start({ target: { kind: 'page' }, page }),
      a: req ? () => again({ angle: 'different', deeper: false, regenerate: false }) : undefined,
      e: req ? () => again({ angle: 'example', deeper: false, regenerate: false }) : undefined,
      g: req ? () => again({ deeper: true, regenerate: false, angle: undefined }) : undefined,
      r: req ? () => again({ regenerate: true, deeper: false, angle: undefined }) : undefined,
    }
    const f = act[e.key]
    if (f) {
      e.preventDefault()
      f()
    }
  }

  return (
    <div className="flex flex-col gap-4" onKeyDown={onKey}>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={primaryButton} disabled={busy} onClick={() => explain.start({ target: { kind: 'page' }, page })} title="Explain this page (p)">
          Explain this page
        </button>
        <button
          type="button"
          className={button}
          disabled={busy}
          onClick={() => {
            const text = getSelection()
            if (!text) {
              setNote('Select some text on the page first.')
              return
            }
            setNote(null)
            explain.start({ target: { kind: 'selection', text }, page })
          }}
        >
          Explain selection
        </button>
      </div>
      {note && <p className="text-sm text-slate-500">{note}</p>}

      <FiguresSection
        page={page}
        vision={vision}
        explain={explain}
        busy={busy}
        onShowFigures={onShowFigures}
        onTrace={(f) => {
          onTab('steps')
          trace.start({ kind: 'figure', figure: f }, page)
        }}
      />

      {title && (
        <section aria-label="Explanation" className="border-t border-slate-200 pt-3 dark:border-slate-800">
          <h3 className="mb-2 text-sm font-semibold" dir="auto">
            {title}
            {req?.deeper && <span className="ms-2 text-xs font-normal text-indigo-600">deeper</span>}
            {req?.angle && <span className="ms-2 text-xs font-normal text-indigo-600">{req.angle === 'example' ? 'another example' : 'another angle'}</span>}
          </h3>
          {explain.status === 'looking' && <Thinking label="Looking at the page…" onStop={explain.stop} />}
          {explain.status === 'thinking' && <Thinking label="Thinking…" onStop={explain.stop} />}
          {explain.text && (
            <Markdown text={explain.text} streaming={explain.status === 'streaming'} onCite={onCite} pageHref={pageHref} />
          )}
          {explain.status === 'streaming' && (
            <div className="mt-2">
              <button type="button" className={button} onClick={explain.stop}>
                Stop
              </button>
            </div>
          )}
          {explain.status === 'interrupted' && <p className="mt-2 text-xs text-slate-500">(interrupted)</p>}
          {explain.truncated && <p className="mt-2 text-xs text-slate-500">This answer was cut short. Try “Go deeper” on a smaller part.</p>}
          {(explain.status === 'done' || explain.status === 'interrupted') && (
            <p className="mt-2 text-[11px] text-slate-400">Keys: p page · a explain differently · e another example · g go deeper · r regenerate</p>
          )}
          {explain.error && (
            <div className="mt-3">
              <FailureLine f={explain.error} onRetry={() => again({ regenerate: explain.error?.code === 'upstream_error' })} />
            </div>
          )}
          {(explain.status === 'done' || explain.status === 'interrupted') && (
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className={button} onClick={() => again({ regenerate: true, deeper: false, angle: undefined })} title="Ask again (r)">
                Regenerate
              </button>
              <button type="button" className={button} onClick={() => again({ angle: 'different', deeper: false, regenerate: false })} title="A new analogy and order (a)">
                Explain differently
              </button>
              <button type="button" className={button} onClick={() => again({ angle: 'example', deeper: false, regenerate: false })} title="One more worked example (e)">
                Another example
              </button>
              <button type="button" className={button} onClick={() => again({ deeper: true, regenerate: false, angle: undefined })} title="Uses the most capable model (g)">
                Go deeper
              </button>
            </div>
          )}
          {explain.status === 'done' && explain.text && title && <VisualPanel title={title} explanation={explain.text} />}
        </section>
      )}
    </div>
  )
}

/** Figures a step-through helps with: processes, data and code (not photos). */
const TRACEABLE: Figure['kind'][] = ['diagram', 'chart', 'table', 'code', 'formula']

/** The Steps tab (F-24, F-37): one call writes the steps; the player needs no more. */
function StepsTab({ page, trace, getSelection, onCite, pageHref }: Props) {
  const [note, setNote] = useState<string | null>(null)
  const busy = trace.status === 'loading'
  const t = trace.target
  const title =
    trace.trace?.title ??
    (t?.kind === 'figure' ? `${KIND_LABEL[t.figure.kind]} on p.${trace.page}` : t?.kind === 'selection' ? `Selection on p.${trace.page}` : t ? `Page ${trace.page}` : null)
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-slate-600 dark:text-slate-300">
        Step through an algorithm or a process one action at a time: the code line, the state after each step, and a prediction to make before some steps.
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={primaryButton} disabled={busy} onClick={() => trace.start({ kind: 'page' }, page)}>
          Step through this page
        </button>
        <button
          type="button"
          className={button}
          disabled={busy}
          onClick={() => {
            const text = getSelection()
            if (!text) {
              setNote('Select some code or a passage on the page first.')
              return
            }
            setNote(null)
            trace.start({ kind: 'selection', text }, page)
          }}
        >
          Step through selection
        </button>
      </div>
      {note && <p className="text-sm text-slate-500">{note}</p>}
      <p className="text-xs text-slate-500">For a diagram or chart, use Steps next to it in the Explain tab’s figure list.</p>
      {title && (
        <section aria-label="Trace" className="flex flex-col gap-3 border-t border-slate-200 pt-3 dark:border-slate-800">
          <h3 className="text-sm font-semibold" dir="auto">
            {title}
          </h3>
          {busy && <Thinking label="Writing the steps…" onStop={trace.stop} />}
          {trace.error && <FailureLine f={trace.error} onRetry={() => t && trace.start(t, trace.page)} />}
          {trace.status === 'ready' && trace.trace && <Tracer key={trace.id} trace={trace.trace} figureUrl={trace.figureUrl} onCite={onCite} pageHref={pageHref} />}
        </section>
      )}
    </div>
  )
}

function FiguresSection({
  page,
  vision,
  explain,
  busy,
  onShowFigures,
  onTrace,
}: {
  page: number
  vision: Vision
  explain: Explain
  busy: boolean
  onShowFigures: () => void
  onTrace: (f: Figure) => void
}) {
  const { tutor } = useApp()
  const t = useTutorState(tutor)
  if (vision.status === 'loading') return null
  if (vision.status === 'running' && explain.status !== 'looking') return <p className="text-sm text-slate-500">Looking at the page…</p>
  if (vision.status === 'ready' && vision.result) {
    const figs = vision.result.figures
    return (
      <section aria-label="Figures on this page">
        <div className="mb-1 flex items-center justify-between">
          <h3 className="text-sm font-semibold">Figures on p.{page}</h3>
          {figs.some((f) => f.bbox) && (
            <button type="button" className="text-xs text-indigo-600 hover:underline" onClick={onShowFigures}>
              Show on page
            </button>
          )}
        </div>
        {figs.length === 0 ? (
          <p className="text-sm text-slate-500">No figures found on this page.</p>
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {figs.map((f) => (
              <li key={f.id} className="flex items-start gap-2">
                <span className="min-w-0 flex-1" dir="auto">
                  <span className="font-medium">{KIND_LABEL[f.kind]}</span>
                  {f.caption ? `: ${f.caption}` : ''}
                  <span className="block text-xs text-slate-500">{f.whatItShows}</span>
                </span>
                <button
                  type="button"
                  className={button}
                  disabled={busy}
                  onClick={() => explain.start({ target: { kind: 'figure', figure: f }, page })}
                >
                  Explain
                </button>
                {TRACEABLE.includes(f.kind) && f.bbox && (
                  <button type="button" className={button} onClick={() => onTrace(f)} title="Step through it, predicting each step">
                    Steps
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    )
  }
  if (t.textOnly) return null
  return (
    <div className="flex flex-col gap-2">
      <button type="button" className={button} disabled={busy || vision.status === 'running'} onClick={() => void vision.run()}>
        Find figures on this page
      </button>
      {vision.error && <FailureLine f={vision.error} onRetry={() => void vision.run()} />}
    </div>
  )
}

function AskTab({ page, chat, getSelection, onCite, pageHref }: Props) {
  const [draft, setDraft] = useState('')
  if (chat.page === null) {
    return (
      <div className="flex flex-col gap-3 text-sm">
        <p className="text-slate-600 dark:text-slate-300">Select text on the page, then ask about it. Or ask about the whole page.</p>
        <button type="button" className={primaryButton} onClick={() => chat.begin(getSelection(), page)}>
          Ask about {getSelection() ? 'the selection' : `page ${page}`}
        </button>
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-3 text-sm">
      <div className="flex items-start gap-2">
        <blockquote className="min-w-0 flex-1 border-s-2 border-indigo-400 ps-2 text-xs text-slate-600 dark:text-slate-300" dir="auto">
          {chat.selection ? chat.selection.slice(0, 300) + (chat.selection.length > 300 ? '…' : '') : `Page ${chat.page}`}
        </blockquote>
        <button type="button" className={button} onClick={chat.reset}>
          New
        </button>
      </div>
      {chat.messages.map((m, i) =>
        m.role === 'user' ? (
          <p key={i} className="self-end rounded-lg bg-indigo-50 px-3 py-2 dark:bg-indigo-500/15" dir="auto">
            {m.content}
          </p>
        ) : (
          <div key={i}>
            <Markdown text={m.content} onCite={onCite} pageHref={pageHref} />
            {m.interrupted && <p className="text-xs text-slate-500">(interrupted)</p>}
          </div>
        ),
      )}
      {chat.busy && !chat.streaming && <Thinking label="Thinking…" onStop={chat.stop} />}
      {chat.streaming && <Markdown text={chat.streaming} streaming onCite={onCite} pageHref={pageHref} />}
      {chat.error && <FailureLine f={chat.error} />}
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          chat.send(draft)
          setDraft('')
        }}
      >
        <textarea
          className="min-h-20 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-900"
          value={draft}
          dir="auto"
          placeholder="Ask a question…"
          aria-label="Your question"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              chat.send(draft)
              setDraft('')
            }
          }}
        />
        <div className="flex gap-2">
          <button type="submit" className={primaryButton} disabled={chat.busy || !draft.trim()}>
            Send
          </button>
          {chat.busy && (
            <button type="button" className={button} onClick={chat.stop}>
              Stop
            </button>
          )}
        </div>
      </form>
    </div>
  )
}
