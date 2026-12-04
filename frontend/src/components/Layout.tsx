import type { ReactNode } from 'react'
import { Link } from 'react-router'

export function TopBar({ children }: { children?: ReactNode }) {
  return (
    <header className="flex h-12 shrink-0 items-center gap-3 border-b border-slate-200 bg-white px-4 dark:border-slate-800 dark:bg-slate-900">
      <Link to="/" className="font-semibold tracking-tight hover:text-indigo-600 dark:hover:text-indigo-400">
        StudyDesk
      </Link>
      {children}
    </header>
  )
}

export function Crumb({ to, children }: { to?: string; children: ReactNode }) {
  return (
    <>
      <span aria-hidden className="text-slate-400">
        ›
      </span>
      {to ? (
        <Link to={to} className="truncate text-slate-600 hover:underline dark:text-slate-300">
          {children}
        </Link>
      ) : (
        <span className="truncate text-slate-600 dark:text-slate-300">{children}</span>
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

export const button =
  'inline-flex items-center justify-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:hover:bg-slate-800'
export const primaryButton =
  'inline-flex items-center justify-center gap-1 rounded-md bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50'
export const input =
  'rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900'
