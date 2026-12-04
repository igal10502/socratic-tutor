// The Check tab (F-07 to F-11, F-16): one question at a time, the hint ladder,
// grading with feedback, level changes as the engine decides them, and the open
// misconceptions for the focus subskill. The answer is never shown with the question.
import { useEffect, useRef, useState } from 'react'
import { Bar } from '../components/Bar.tsx'
import { button, primaryButton } from '../components/Layout.tsx'
import { Markdown } from '../components/Markdown.tsx'
import { localDate } from '../lib/format.ts'
import { DRILL_HELP, type ExplainTarget } from './calls.ts'
import { isDue } from './engine.ts'
import { skillMapText } from './summary.ts'
import type { Check } from './useCheck.ts'
import type { Failure } from './useStudy.ts'

const HINT_NAMES: readonly string[] = ['Nudge', 'Pointer', 'Worked example']

function Waiting({ label, onStop }: { label: string; onStop: () => void }) {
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

function ErrorLine({ f, onRetry }: { f: Failure; onRetry?: () => void }) {
  const retry = onRetry && f.action !== 'hide-tutor'
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-500/10 dark:text-red-300">
      <span className="min-w-0 flex-1">{f.message}</span>
      {retry && (
        <button type="button" className={button} onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  )
}

interface Props {
  check: Check
  onCite: (page: number) => void
  pageHref: (page: number) => string
  onExplainMissed: (t: ExplainTarget) => void
}

/** F-19 keyboard commands in the Check tab (not while typing an answer). */
export const CHECK_KEYS = 'h hint · s skip · d draw · [ easier · ] harder · m map · n next · Ctrl+Enter submit'

export function CheckTab({ check, onCite, pageHref, onExplainMissed }: Props) {
  const [draft, setDraft] = useState('')
  const [showMap, setShowMap] = useState(false)
  if (!check.available) return <p className="text-sm text-slate-600 dark:text-slate-300">{check.reason}</p>
  const focus = check.skills.find((s) => s.slug === check.focus) ?? check.skills[0]
  const planned = check.plan ? check.skills.find((s) => s.slug === check.plan!.skillId) : null
  const open = check.mistakes.filter((m) => m.open && m.skillSlug === focus.slug)
  const busy = check.phase === 'loading' || check.phase === 'grading'
  const today = localDate()
  const cram = check.cram
  // Cram mode lists the high-yield skills first, in rank order.
  const ordered = cram
    ? [...cram.ranked.map((id) => check.skills.find((s) => s.slug === id)!), ...check.skills.filter((s) => !cram.ranked.includes(s.slug))]
    : check.skills

  const asking = check.phase === 'question'
  const onKey = (e: React.KeyboardEvent) => {
    const t = e.target as HTMLElement
    if (t.closest('textarea, input, select') || e.ctrlKey || e.metaKey || e.altKey) return
    const act: Record<string, (() => void) | undefined> = {
      h: asking ? check.hint : undefined,
      s: asking
        ? () => {
            setDraft('')
            check.skip()
          }
        : undefined,
      d: asking ? check.draw : undefined,
      '[': asking ? check.easier : undefined,
      ']': asking ? check.harder : undefined,
      m: () => setShowMap((x) => !x),
      n: check.phase === 'idle' || check.phase === 'result' ? () => (setDraft(''), check.next()) : undefined,
    }
    const f = act[e.key]
    if (f) {
      e.preventDefault()
      f()
    }
  }

  return (
    <div className="flex flex-col gap-4 text-sm" onKeyDown={onKey}>
      <div className="flex flex-col gap-1.5">
        <label className="flex items-center gap-2">
          <span className="text-slate-500">Practise</span>
          <select
            className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2 py-1 dark:border-slate-700 dark:bg-slate-900"
            value={focus.slug}
            disabled={busy}
            onChange={(e) => check.setFocus(e.target.value)}
          >
            {ordered.map((s) => (
              <option key={s.slug} value={s.slug}>
                {s.level >= check.target ? '✓ ' : ''}
                {s.name} ({s.level}/5)
                {isDue(s.review, today) ? ' · review due' : ''}
                {cram?.skipped.includes(s.slug) ? ' · low yield' : ''}
              </option>
            ))}
          </select>
        </label>
        <div className="flex items-center gap-2 text-xs text-slate-500">
          <Bar level={focus.level} />
          <span>
            Level {focus.level}/5 · target {check.target}
            {focus.level < 5 && focus.level + 1 <= 5 && ` · ${focus.streak} of 2 toward ${focus.level + 1}`}
          </span>
        </div>
        <button type="button" className="self-start text-xs text-indigo-600 hover:underline dark:text-indigo-400" aria-expanded={showMap} onClick={() => setShowMap((x) => !x)} title="Show the skill map (m)">
          {showMap ? 'Hide the skill map' : 'Skill map'}
        </button>
        {showMap && (
          <pre className="overflow-x-auto rounded-md bg-slate-50 p-2 font-mono text-[11px] leading-snug dark:bg-slate-950" dir="auto" aria-label="Skill map">
            {skillMapText({
              course: { name: check.courseName, mode: check.mode, deadline: null },
              skills: check.skills.map((s) => ({ slug: s.slug, name: s.name, level: s.level, review: s.review })),
              openMistakes: check.mistakes.filter((m) => m.open).map((m) => ({ skill: m.skillSlug, misconception: m.misconception })),
              nextFocus: focus.slug,
              today,
            })}
          </pre>
        )}
        {cram && (
          <p className="text-xs text-amber-800 dark:text-amber-300">
            Cram mode: high-yield subskills first (exam weight × gap to level 4), short exam-style questions.
          </p>
        )}
      </div>

      {check.phase === 'idle' && (
        <div className="flex flex-col gap-2">
          <button type="button" className={primaryButton} onClick={() => check.next()}>
            {check.result ? 'Next question' : isDue(focus.review, today) ? 'Start review' : 'Ask me a question'}
          </button>
          {check.error && <ErrorLine f={check.error} onRetry={() => check.next()} />}
        </div>
      )}
      {check.phase === 'loading' && <Waiting label="Writing a question…" onStop={check.stop} />}

      {(check.phase === 'question' || check.phase === 'grading' || check.phase === 'result') && check.question && check.plan && (
        <section aria-label="Question" className="flex flex-col gap-3 rounded-lg border border-slate-200 p-3 dark:border-slate-800">
          <div className="flex flex-wrap gap-1.5 text-xs">
            <span className="rounded-full bg-slate-100 px-2 py-0.5 dark:bg-slate-800" title={DRILL_HELP[check.plan.kind]}>
              {check.plan.kind.replace(/-/g, ' ')}
            </span>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 dark:bg-slate-800">
              {check.plan.isReview ? `review · ${planned?.name ?? ''}` : `toward level ${check.plan.targetLevel}`}
            </span>
            {check.plan.adversarial && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-amber-900 dark:bg-amber-500/20 dark:text-amber-200">tricky</span>}
            {planned && !check.plan.isReview && check.plan.targetLevel !== planned.level + 1 && (
              <span className="rounded-full bg-sky-100 px-2 py-0.5 text-sky-900 dark:bg-sky-500/20 dark:text-sky-200" title="Above or below your next level: it doesn't count toward promotion">
                {check.plan.targetLevel > planned.level + 1 ? 'harder' : 'easier'}
              </span>
            )}
          </div>
          {check.figure && (
            <figure className="flex flex-col gap-1">
              <img src={check.figure.url} alt={`The ${check.figure.label} from page ${check.figure.page}`} className="max-h-64 w-full rounded border border-slate-200 object-contain dark:border-slate-700" />
              <figcaption className="text-xs text-slate-500">
                From{' '}
                <button type="button" className="underline" onClick={() => onCite(check.figure!.page)}>
                  p. {check.figure.page}
                </button>{' '}
                · {check.figure.label}
              </figcaption>
            </figure>
          )}
          <Markdown text={check.question.question} onCite={onCite} pageHref={pageHref} />
          {check.phase === 'question' && (
            <div className="flex flex-wrap gap-1.5 text-xs">
              <button type="button" className={`${button} px-2 py-1 text-xs`} disabled={check.plan.targetLevel <= 1} onClick={check.easier} title="A fresh question one level easier ([)">
                Easier
              </button>
              <button type="button" className={`${button} px-2 py-1 text-xs`} disabled={check.plan.targetLevel >= 5} onClick={check.harder} title="A fresh question one level harder (])">
                Harder
              </button>
              <button type="button" className={`${button} px-2 py-1 text-xs`} disabled={check.drawing.status === 'running'} onClick={check.draw} title="A diagram or table of the question, without the answer (d)">
                {check.drawing.status === 'running' ? 'Drawing…' : 'Draw it'}
              </button>
            </div>
          )}
          {check.drawing.text && <Markdown text={check.drawing.text} streaming={check.drawing.status === 'running'} onCite={onCite} pageHref={pageHref} />}
          {check.drawing.error && <ErrorLine f={check.drawing.error} onRetry={check.draw} />}

          {check.hintRung > 0 && check.hintRung < 4 && (
            <ol className="flex flex-col gap-2" aria-label="Hints">
              {check.question.hints.slice(0, check.hintRung).map((h, i) => (
                <li key={i} className="rounded-md bg-indigo-50 px-3 py-2 dark:bg-indigo-500/10">
                  <span className="mb-1 block text-xs font-semibold text-indigo-700 dark:text-indigo-300">{HINT_NAMES[i]}</span>
                  <Markdown text={h} onCite={onCite} pageHref={pageHref} />
                </li>
              ))}
            </ol>
          )}

          {check.phase !== 'result' && (
            <form
              className="flex flex-col gap-2"
              onSubmit={(e) => {
                e.preventDefault()
                check.submit(draft)
              }}
            >
              <textarea
                className="min-h-28 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-[13px] dark:border-slate-700 dark:bg-slate-900"
                placeholder="Your answer…"
                aria-label="Your answer"
                dir="auto"
                value={draft}
                disabled={check.phase === 'grading'}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && draft.trim()) {
                    e.preventDefault()
                    check.submit(draft)
                  }
                }}
              />
              <PhotoInput check={check} />
              {check.phase === 'grading' ? (
                <Waiting label="Grading…" onStop={check.stop} />
              ) : (
                <div className="flex flex-wrap gap-2">
                  <button type="submit" className={primaryButton} disabled={!draft.trim() && !check.photo}>
                    Submit
                  </button>
                  <button
                    type="button"
                    className={button}
                    disabled={check.hintRung >= Math.min(3, check.question.hints.length)}
                    onClick={check.hint}
                    title="More help: each rung gives away a little more (more than a nudge means this answer won't count toward promotion)"
                  >
                    {check.hintRung < Math.min(3, check.question.hints.length) ? `Hint: ${(HINT_NAMES[check.hintRung] ?? '').toLowerCase()}` : 'No more hints'}
                  </button>
                  <button type="button" className={button} onClick={check.reveal}>
                    Show answer
                  </button>
                  <button
                    type="button"
                    className={button}
                    onClick={() => {
                      setDraft('')
                      check.skip()
                    }}
                  >
                    Skip
                  </button>
                </div>
              )}
              {check.error && <ErrorLine f={check.error} onRetry={() => check.submit(draft)} />}
            </form>
          )}
        </section>
      )}

      {check.phase === 'result' && check.result && check.question && (
        <section aria-label="Result" className="flex flex-col gap-3">
          <Verdict result={check.result} target={check.plan?.targetLevel ?? 0} />
          {check.answer && (
            <blockquote className="border-s-2 border-slate-300 ps-2 font-mono text-[13px] whitespace-pre-wrap text-slate-600 dark:border-slate-700 dark:text-slate-300" dir="auto">
              {check.answer}
            </blockquote>
          )}
          <Markdown text={check.result.feedback} onCite={onCite} pageHref={pageHref} />
          <details open={check.result.verdict === 'revealed'} className="rounded-md border border-slate-200 p-2 dark:border-slate-800">
            <summary className="cursor-pointer text-xs font-semibold text-slate-500">Model answer</summary>
            <div className="mt-2">
              <Markdown text={check.question.expected} onCite={onCite} pageHref={pageHref} />
            </div>
          </details>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={primaryButton}
              onClick={() => {
                setDraft('')
                check.next()
              }}
            >
              {check.result.verdict === 'correct' ? 'Next question' : 'Try a fresh one'}
            </button>
            {check.result.verdict !== 'correct' && planned && (
              <button
                type="button"
                className={button}
                onClick={() =>
                  onExplainMissed({ kind: 'missed', skill: planned.name, question: check.question!.question, answer: check.answer, feedback: check.result!.feedback })
                }
              >
                Explain what I missed
              </button>
            )}
          </div>
        </section>
      )}

      {check.summary && <SessionSummary text={check.summary} onClose={check.closeSummary} />}
      {!check.summary && check.stats.answered > 0 && !busy && (
        <button type="button" className={`${button} self-start`} onClick={check.endSession} title="Show the skill map, what changed and what is due, ready to copy">
          End session · {check.stats.answered} answered
        </button>
      )}

      <p className="text-[11px] text-slate-400">Keys: {CHECK_KEYS}</p>

      {open.length > 0 && (
        <section aria-label="Open misconceptions" className="border-t border-slate-200 pt-3 dark:border-slate-800">
          <h3 className="mb-2 text-xs font-semibold text-slate-500 uppercase">Open misconceptions · {focus.name}</h3>
          <ul className="flex flex-col gap-1.5">
            {open.map((m) => (
              <li key={m.id} className="flex items-start gap-2">
                <span className="min-w-0 flex-1" dir="auto">
                  {m.misconception}
                </span>
                <button type="button" className="text-xs text-slate-500 hover:underline" onClick={() => check.closeMistake(m)} title="Mark as understood">
                  Got it
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

function Verdict({ result, target }: { result: NonNullable<Check['result']>; target: number }) {
  const tone =
    result.verdict === 'correct'
      ? 'bg-emerald-50 text-emerald-900 dark:bg-emerald-500/10 dark:text-emerald-200'
      : result.verdict === 'partial'
        ? 'bg-amber-50 text-amber-900 dark:bg-amber-500/10 dark:text-amber-200'
        : 'bg-red-50 text-red-900 dark:bg-red-500/10 dark:text-red-200'
  const label = { correct: 'Correct', partial: 'Partly right', wrong: 'Not quite', revealed: 'Answer shown' }[result.verdict]
  const change =
    result.change === 'promoted'
      ? `Level up: ${result.levelBefore} → ${result.levelAfter}`
      : result.change === 'demoted'
        ? `Back to level ${result.levelAfter}: this kind of question was missed twice`
        : result.verdict === 'correct' && target === result.levelBefore + 1
          ? `Counts toward level ${target}`
          : null
  return (
    <div role="status" className={`rounded-md px-3 py-2 ${tone}`}>
      <p className="font-semibold">{label}</p>
      {change && <p className="text-xs">{change}</p>}
      {result.misconception && <p className="text-xs">Logged misconception: {result.misconception}</p>}
      {result.cleared && <p className="text-xs">Misconception cleared: {result.cleared}</p>}
    </div>
  )
}

/** F-36: attach a photo of hand-drawn work (a Gantt chart, a tree, a trace on paper). */
function PhotoInput({ check }: { check: Check }) {
  const ref = useRef<HTMLInputElement>(null)
  return (
    <div className="flex flex-col gap-1.5">
      {check.photo ? (
        <div className="flex items-start gap-2">
          <img src={check.photo.url} alt="Your photo" className="max-h-32 rounded border border-slate-200 dark:border-slate-700" />
          <button type="button" className="text-xs text-slate-500 hover:text-red-600" disabled={check.phase === 'grading'} onClick={() => check.setPhoto(null)}>
            Remove photo
          </button>
        </div>
      ) : (
        <button
          type="button"
          className="self-start text-xs text-indigo-600 hover:underline disabled:opacity-50 dark:text-indigo-400"
          disabled={check.phase === 'grading'}
          onClick={() => ref.current?.click()}
          title="Drew it on paper? Add a photo and Claude grades it with your text"
        >
          + Add a photo of your work
        </button>
      )}
      {check.photoError && <span className="text-xs text-red-600">{check.photoError}</span>}
      <input
        ref={ref}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0] ?? null
          e.target.value = ''
          if (f) check.setPhoto(f)
        }}
      />
    </div>
  )
}

/** Session-end summary (skill: "Session end"): plain text the user can copy. */
function SessionSummary({ text, onClose }: { text: string; onClose: () => void }) {
  const [copied, setCopied] = useState<'no' | 'yes' | 'select'>('no')
  const areaRef = useRef<HTMLTextAreaElement>(null)
  const copy = async () => {
    const area = areaRef.current
    try {
      await navigator.clipboard.writeText(text)
      setCopied('yes')
    } catch {
      // The clipboard API can be blocked inside the artifact frame: select the text
      // and try the older copy command, else ask for Ctrl+C.
      area?.focus()
      area?.select()
      let ok = false
      try {
        ok = document.execCommand('copy')
      } catch {
        ok = false
      }
      setCopied(ok ? 'yes' : 'select')
    }
  }
  return (
    <section aria-label="Session summary" className="flex flex-col gap-2 rounded-lg border border-indigo-200 p-3 dark:border-indigo-500/30">
      <h3 className="font-semibold">Session summary</h3>
      <p className="text-xs text-slate-500">Paste the RESUME block into a Claude chat to carry on there.</p>
      <textarea
        ref={areaRef}
        readOnly
        dir="auto"
        aria-label="Session summary text"
        className="h-72 w-full resize-y rounded-md border border-slate-300 bg-slate-50 p-2 font-mono text-[12px] leading-snug whitespace-pre dark:border-slate-700 dark:bg-slate-950"
        value={text}
        onFocus={(e) => e.currentTarget.select()}
      />
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={primaryButton} onClick={() => void copy()}>
          Copy summary
        </button>
        <button type="button" className={button} onClick={onClose}>
          Close
        </button>
        {copied === 'yes' && <span className="text-xs text-emerald-700 dark:text-emerald-400">Copied</span>}
        {copied === 'select' && <span className="text-xs text-slate-500">Selected: press Ctrl+C (or ⌘C) to copy</span>}
      </div>
    </section>
  )
}
