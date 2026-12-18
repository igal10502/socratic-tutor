// Step-through tracers (F-24 algorithms, F-37 process figures): Claude writes the
// steps once as data; the app plays them back with no further calls. Before some
// steps the user predicts what happens next (skill: "predict before advancing").
// Pure: the trace shape, its validator and the player's state machine.

export interface TraceQuestion {
  prompt: string
  choices: string[]
  /** Index into choices. */
  answer: number
  /** Why that is what happens (shown after answering). */
  why: string
}

export interface TraceStep {
  /** Short label, e.g. "t = 4" or "Line 3". */
  label: string
  /** What happens in this step and why (markdown). */
  explain: string
  /** Variables, queues, registers... as shown after this step. */
  state: Array<{ name: string; value: string }>
  /** Names in `state` that changed in this step. */
  changed: string[]
  /** 1-based line of `code` this step runs, if any. */
  line: number | null
  /** F-37: the part of the figure this step is about, as fractions of the figure image. */
  region: [number, number, number, number] | null
  /** Asked before this step is shown: predict it. */
  question: TraceQuestion | null
}

export interface Trace {
  title: string
  /** Code being traced (F-24), or '' for a process figure. */
  code: string
  language: string
  steps: TraceStep[]
}

export const MAX_STEPS = 40

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const frac = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : null)

function readRegion(v: unknown): TraceStep['region'] {
  if (!Array.isArray(v) || v.length !== 4) return null
  const r = v.map(frac)
  if (r.some((x) => x === null)) return null
  const [x, y, w, h] = r as number[]
  return w > 0 && h > 0 ? [x, y, Math.min(w, 1 - x), Math.min(h, 1 - y)] : null
}

function readQuestion(v: unknown): TraceQuestion | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  const choices = Array.isArray(o.choices) ? o.choices.map((c) => str(c, 300)).filter(Boolean).slice(0, 5) : []
  const answer = typeof o.answer === 'number' ? Math.floor(o.answer) : -1
  const prompt = str(o.prompt, 600)
  if (!prompt || choices.length < 2 || answer < 0 || answer >= choices.length) return null
  return { prompt, choices, answer, why: str(o.why, 1000) }
}

export function validateTrace(v: unknown): Trace | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const o = v as Record<string, unknown>
  if (!Array.isArray(o.steps)) return null
  const code = typeof o.code === 'string' ? o.code.replace(/\r/g, '').replace(/\s+$/, '').slice(0, 6000) : ''
  const lines = code ? code.split('\n').length : 0
  const steps = o.steps.slice(0, MAX_STEPS).flatMap((s): TraceStep[] => {
    if (!s || typeof s !== 'object') return []
    const r = s as Record<string, unknown>
    const explain = str(r.explain, 3000)
    if (!explain) return []
    const state = Array.isArray(r.state)
      ? r.state
          .map((x) => (x && typeof x === 'object' ? { name: str((x as Record<string, unknown>).name, 80), value: str(String((x as Record<string, unknown>).value ?? ''), 300) } : null))
          .filter((x): x is { name: string; value: string } => !!x && !!x.name)
          .slice(0, 16)
      : []
    const names = new Set(state.map((x) => x.name))
    const line = typeof r.line === 'number' && r.line >= 1 && r.line <= lines ? Math.floor(r.line) : null
    return [
      {
        label: str(r.label, 60),
        explain,
        state,
        changed: Array.isArray(r.changed) ? r.changed.map((c) => str(c, 80)).filter((c) => names.has(c)) : [],
        line,
        region: readRegion(r.region),
        question: readQuestion(r.question),
      },
    ]
  })
  if (steps.length < 2) return null
  // The first step can't be predicted: nothing has been shown yet.
  steps[0].question = null
  return { title: str(o.title, 160) || 'Step through', code, language: str(o.language, 30).toLowerCase(), steps }
}

// ---------- the player ----------

export interface TracerState {
  step: number
  /** Answers given to the prediction before each step (by step index): the chosen index. */
  answers: Record<number, number>
  /** Predictions skipped with "Just show me". */
  skipped: number[]
}

export const startTracer = (): TracerState => ({ step: 0, answers: {}, skipped: [] })

/** The prediction waiting before the next step, if any. */
export function pendingQuestion(t: Trace, s: TracerState): TraceQuestion | null {
  const next = s.step + 1
  const q = t.steps[next]?.question
  if (!q || next in s.answers || s.skipped.includes(next)) return null
  return q
}

export type TracerAction = { type: 'next' } | { type: 'back' } | { type: 'answer'; choice: number } | { type: 'skip' } | { type: 'restart' } | { type: 'goto'; step: number }

export function stepTracer(t: Trace, s: TracerState, a: TracerAction): TracerState {
  const last = t.steps.length - 1
  switch (a.type) {
    case 'next':
      // Can't move past an unanswered prediction.
      return s.step >= last || pendingQuestion(t, s) ? s : { ...s, step: s.step + 1 }
    case 'back':
      return { ...s, step: Math.max(0, s.step - 1) }
    case 'answer': {
      const q = pendingQuestion(t, s)
      if (!q) return s
      // Answering records the prediction; the step itself is shown by the next "next".
      return { ...s, answers: { ...s.answers, [s.step + 1]: a.choice } }
    }
    case 'skip':
      return pendingQuestion(t, s) ? { ...s, skipped: [...s.skipped, s.step + 1] } : s
    case 'restart':
      return startTracer()
    case 'goto':
      // Only to steps already reached (no peeking past an open prediction).
      return a.step >= 0 && a.step <= s.step ? { ...s, step: a.step } : s
  }
}

/** Predictions made and how many were right. */
export function tracerScore(t: Trace, s: TracerState): { right: number; asked: number } {
  const entries = Object.entries(s.answers)
  return { right: entries.filter(([i, c]) => t.steps[Number(i)]?.question?.answer === c).length, asked: entries.length }
}
