// The step-through player (F-24, F-37): code with the current line marked, the
// state after each step with what changed highlighted, the step's explanation,
// the figure with this step's part outlined, and "predict before advancing".
import { useReducer } from 'react'
import { button, primaryButton } from '../components/Layout.tsx'
import { Markdown } from '../components/Markdown.tsx'
import { pendingQuestion, startTracer, stepTracer, tracerScore, type Trace, type TracerAction, type TracerState } from './tracer.ts'

interface Props {
  trace: Trace
  figureUrl: string | null
  onCite: (page: number) => void
  pageHref: (page: number) => string
}

export function Tracer({ trace, figureUrl, onCite, pageHref }: Props) {
  const [s, dispatch] = useReducer((st: TracerState, a: TracerAction) => stepTracer(trace, st, a), undefined, startTracer)
  const step = trace.steps[s.step]
  const q = pendingQuestion(trace, s)
  const answered = s.step + 1 in s.answers ? { choice: s.answers[s.step + 1], q: trace.steps[s.step + 1].question! } : null
  const last = s.step === trace.steps.length - 1
  const score = tracerScore(trace, s)
  const codeLines = trace.code ? trace.code.split('\n') : []

  return (
    <section aria-label="Step-through" className="flex flex-col gap-3 text-sm">
      <div className="flex items-center gap-3">
        <span className="font-medium">
          Step {s.step + 1} of {trace.steps.length}
          {step.label && <span className="ms-2 font-normal text-slate-500">{step.label}</span>}
        </span>
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
          <div className="h-full bg-indigo-500 transition-all" style={{ width: `${((s.step + 1) / trace.steps.length) * 100}%` }} />
        </div>
      </div>

      {figureUrl && (
        <div className="relative self-start">
          <img src={figureUrl} alt="The figure being stepped through" className="max-h-72 rounded border border-slate-200 dark:border-slate-700" />
          {step.region && (
            <div
              className="pointer-events-none absolute rounded border-2 border-amber-500 bg-amber-400/20 transition-all"
              style={{ left: `${step.region[0] * 100}%`, top: `${step.region[1] * 100}%`, width: `${step.region[2] * 100}%`, height: `${step.region[3] * 100}%` }}
              aria-label="This step's part of the figure"
            />
          )}
        </div>
      )}

      {codeLines.length > 0 && (
        <pre className="overflow-x-auto rounded-md border border-slate-200 bg-slate-50 py-2 font-mono text-[12.5px] leading-relaxed dark:border-slate-800 dark:bg-slate-950" dir="ltr" aria-label="Code">
          {codeLines.map((l, i) => (
            <div
              key={i}
              className={`flex gap-3 px-2 ${step.line === i + 1 ? 'bg-amber-200/70 dark:bg-amber-500/25' : ''}`}
              aria-current={step.line === i + 1 ? 'step' : undefined}
            >
              <span className="w-6 shrink-0 text-end text-slate-400 select-none">{i + 1}</span>
              <span className="whitespace-pre">{l || ' '}</span>
            </div>
          ))}
        </pre>
      )}

      {step.state.length > 0 && (
        <table className="w-full border-collapse text-[13px]" aria-label="State after this step">
          <tbody>
            {step.state.map((v) => {
              const changed = step.changed.includes(v.name)
              return (
                <tr key={v.name} className={changed ? 'bg-emerald-100/70 dark:bg-emerald-500/15' : ''}>
                  <th scope="row" className="w-1/3 border border-slate-200 px-2 py-1 text-start font-mono font-medium dark:border-slate-800">
                    {v.name}
                  </th>
                  <td className="border border-slate-200 px-2 py-1 font-mono dark:border-slate-800" dir="auto">
                    {v.value}
                    {changed && <span className="ms-2 text-[11px] text-emerald-700 dark:text-emerald-400">changed</span>}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}

      <Markdown text={step.explain} onCite={onCite} pageHref={pageHref} />

      {q && (
        <div role="group" aria-label="Predict the next step" className="flex flex-col gap-2 rounded-lg border border-indigo-200 bg-indigo-50 p-3 dark:border-indigo-500/30 dark:bg-indigo-500/10">
          <p className="font-medium" dir="auto">
            Predict: {q.prompt}
          </p>
          <div className="flex flex-col gap-1.5">
            {q.choices.map((c, i) => (
              <button key={i} type="button" className={`${button} justify-start text-start`} onClick={() => dispatch({ type: 'answer', choice: i })} dir="auto">
                {c}
              </button>
            ))}
          </div>
          <button type="button" className="self-start text-xs text-slate-500 hover:underline" onClick={() => dispatch({ type: 'skip' })}>
            Just show me
          </button>
        </div>
      )}

      {answered && (
        <div
          role="status"
          className={`rounded-md px-3 py-2 ${answered.choice === answered.q.answer ? 'bg-emerald-50 text-emerald-900 dark:bg-emerald-500/10 dark:text-emerald-200' : 'bg-amber-50 text-amber-900 dark:bg-amber-500/10 dark:text-amber-200'}`}
        >
          <p className="font-semibold">{answered.choice === answered.q.answer ? 'Right.' : `Not quite: it’s “${answered.q.choices[answered.q.answer]}”.`}</p>
          {answered.q.why && (
            <p className="text-xs" dir="auto">
              {answered.q.why}
            </p>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={button} disabled={s.step === 0} onClick={() => dispatch({ type: 'back' })}>
          Back
        </button>
        {!last && !q && (
          <button type="button" className={primaryButton} onClick={() => dispatch({ type: 'next' })}>
            {answered ? 'Show this step' : 'Next step'}
          </button>
        )}
        {last && (
          <button type="button" className={button} onClick={() => dispatch({ type: 'restart' })}>
            Start again
          </button>
        )}
        {score.asked > 0 && (
          <span className="ms-auto text-xs text-slate-500">
            Predictions: {score.right} of {score.asked} right
          </span>
        )}
      </div>
      {last && <p className="text-xs text-slate-500">That’s the whole trace. Try the Check tab to test it without the steps.</p>}
    </section>
  )
}
