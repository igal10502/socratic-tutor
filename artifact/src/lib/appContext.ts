// App-wide context: the Platform and the record functions built on its store.
import { createContext, useContext } from 'react'
import type { Platform } from '../platform/types.ts'
import type { Tutor } from '../tutor/client.ts'
import type { Repo } from './model.ts'

export interface AppCtx {
  platform: Platform
  repo: Repo
  tutor: Tutor
}

export const AppContext = createContext<AppCtx | null>(null)

export function useApp(): AppCtx {
  const v = useContext(AppContext)
  if (!v) throw new Error('useApp outside AppProvider')
  return v
}
