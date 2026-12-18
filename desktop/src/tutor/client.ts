// Runs tutor calls through the Platform. Keeps the per-view tutor state the UI
// shows: how many calls this session made (A-01), whether the tutor is hidden for
// this view, and whether images are off (text-only mode). Never retries.
import { useSyncExternalStore } from 'react'
import { actionFor, describeError, toPlatformError } from '../platform/errors.ts'
import type { AskResult, Platform, PlatformError, TaskName } from '../platform/types.ts'
import type { CallSpec } from './calls.ts'

export type Speed = 'fast' | 'thorough'
const SPEED_KEY = 'tutor.speed'

function readSpeed(): Speed {
  try {
    return localStorage.getItem(SPEED_KEY) === 'thorough' ? 'thorough' : 'fast'
  } catch {
    return 'fast'
  }
}

export interface TutorState {
  calls: number
  /** fast = Claude thinks less before answering (effort: low); "Go deeper" is never fast. */
  speed: Speed
  /** Set once a code says the tutor can't run in this view; the reason for the UI. */
  hidden: string | null
  /** Set when images can't be sent; the tutor works from text. */
  textOnly: string | null
}

export interface RunOptions {
  /** [page] or [page, crop], matching spec.images. */
  images?: Blob[]
  signal?: AbortSignal
  onText?: (text: string) => void
}

export interface Tutor {
  state(): TutorState
  subscribe(fn: () => void): () => void
  /** Whether page images should be sent at all. */
  canSendImages(): boolean
  setSpeed(s: Speed): void
  run(spec: CallSpec, opts?: RunOptions): Promise<AskResult>
  runJson(spec: CallSpec, opts?: RunOptions): Promise<unknown>
}

/** Which task a call belongs to (the user picks an AI per task in the desktop app). */
const TASK_OF: Record<string, TaskName> = {
  default: 'explain',
  trace: 'explain',
  chat: 'chat',
  question: 'check',
  grade: 'check',
  draw: 'check',
  practice: 'check',
  assessQuestions: 'check',
  assessGrade: 'check',
  skillMap: 'organize',
  meaning: 'organize',
  flashcards: 'organize',
  cheatSheet: 'organize',
  vision: 'read',
}

export const taskOf = (spec: Pick<CallSpec, 'fixture'>): TaskName => TASK_OF[spec.fixture] ?? 'explain'

export function createTutor(platform: Platform): Tutor {
  let state: TutorState = {
    calls: 0,
    speed: readSpeed(),
    hidden: platform.capabilities.sample.available ? null : (platform.capabilities.sample.reason ?? 'The tutor is not available.'),
    textOnly: platform.capabilities.images.available ? null : (platform.capabilities.images.reason ?? 'Images are off.'),
  }
  const listeners = new Set<() => void>()
  const set = (patch: Partial<TutorState>) => {
    state = { ...state, ...patch }
    for (const l of listeners) l()
  }

  const imagesFor = (spec: CallSpec, opts?: RunOptions): Blob[] | undefined => {
    if (spec.images === 'none' || state.textOnly || !opts?.images?.length) return undefined
    return spec.images === 'page' || spec.images === 'photo' ? opts.images.slice(0, 1) : opts.images.slice(0, 2)
  }

  const onError = (e: unknown): never => {
    const err: PlatformError = toPlatformError(e)
    const action = actionFor(err)
    if (action === 'hide-tutor') set({ hidden: describeError(err) })
    if (action === 'text-only') set({ textOnly: describeError(err) })
    throw err
  }

  const common = (spec: CallSpec, opts?: RunOptions) => {
    if (state.hidden) throw { code: 'unavailable', message: state.hidden } satisfies PlatformError
    set({ calls: state.calls + 1 })
    return {
      tier: spec.tier,
      task: taskOf(spec),
      ...(state.speed === 'fast' && spec.tier !== 'complex' ? { effort: 'low' as const } : {}),
      cache: spec.cache,
      fixture: spec.fixture,
      signal: opts?.signal,
      onText: opts?.onText,
      images: imagesFor(spec, opts),
    }
  }

  return {
    state: () => state,
    subscribe: (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    canSendImages: () => !state.textOnly,
    setSpeed: (speed) => {
      set({ speed })
      try {
        localStorage.setItem(SPEED_KEY, speed)
      } catch {
        // per-browser convenience only
      }
    },
    run: async (spec, opts) => {
      const o = common(spec, opts)
      return platform.ask(spec.input, o).catch(onError)
    },
    runJson: async (spec, opts) => {
      const o = common(spec, opts)
      return platform.askJson(spec.input, o).catch(onError)
    },
  }
}

export function useTutorState(tutor: Tutor): TutorState {
  return useSyncExternalStore(tutor.subscribe, tutor.state)
}
