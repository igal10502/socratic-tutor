// Adapted from frontend/src/components/Layout.tsx: react-router Links became plain
// hash links, and the top bar carries the usage note and the A-02 notices.
import type { ReactNode } from 'react'
import { useApp } from '../lib/appContext.ts'
import { useTutorState } from '../tutor/client.ts'
import type { CapabilityName } from '../platform/types.ts'

export function TopBar({ children }: { children?: ReactNode }) {
  return (
    <>
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-slate-200 bg-white px-4 dark:border-slate-800 dark:bg-slate-900">
        <a href="#library" className="shrink-0 font-semibold tracking-tight hover:text-indigo-600 dark:hover:text-indigo-400">
          StudyDesk
        </a>
        {children}
      </header>
      <Notices />
    </>
  )
}

/** A-02: one line per unavailable capability that this phase uses. */
const NOTICE_CAPS: CapabilityName[] = ['db', 'assets']

export function Notices() {
  const { platform } = useApp()
  const lines = NOTICE_CAPS.map((c) => platform.capabilities[c]).filter((s) => !s.available)
  if (lines.length === 0) return null
  return (
    <div role="status" className="border-b border-amber-200 bg-amber-50 px-4 py-1.5 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
      {lines.map((s) => (
        <p key={s.reason}>{s.reason}</p>
      ))}
    </div>
  )
}

export function Crumb({ to, children }: { to?: string; children: ReactNode }) {
  return (
    <>
      <span aria-hidden className="text-slate-400">
        ›
      </span>
      {to ? (
        <a href={to} className="min-w-8 truncate text-slate-600 hover:underline dark:text-slate-300" dir="auto">
          {children}
        </a>
      ) : (
        <span className="min-w-8 truncate text-slate-600 dark:text-slate-300" dir="auto">
          {children}
        </span>
      )}
    </>
  )
}

export function Page({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-[15px] text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {children}
    </div>
  )
}

/** A-01: the tutor runs on the viewer's own Claude plan; show how many calls this session made. */
export function UsageNote() {
  const { tutor, platform } = useApp()
  const { calls } = useTutorState(tutor)
  // Desktop app: each task runs on the AI the user picked, on their own plan.
  const plan = platform.kind === 'desktop' ? 'your own AI plans' : 'your Claude plan'
  return (
    <span className="text-xs whitespace-nowrap text-slate-500" title={`Every tutor answer uses ${plan}`}>
      <span className="hidden xl:inline">Tutor uses {plan} · </span>
      {calls} {calls === 1 ? 'call' : 'calls'}
      <span className="hidden xl:inline"> this session</span>
    </span>
  )
}

/** The top-bar link to the Review screen, with today's due count. */
export function ReviewLink({ due }: { due: number | null }) {
  return (
    <a href="#review" className={`${button} whitespace-nowrap`} title="Subskills due for review today, across courses">
      Review{due ? ` (${due})` : ''}
    </a>
  )
}

export function LoadError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 p-6 text-red-700 dark:text-red-400">
      <span>{message}</span>
      {onRetry && (
        <button type="button" className={button} onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  )
}

export const button =
  'inline-flex items-center justify-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:hover:bg-slate-800'
export const primaryButton =
  'inline-flex items-center justify-center gap-1 rounded-md bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50'
export const input =
  'rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900'
