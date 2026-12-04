import { useState, type ReactNode } from 'react'
import type { Platform } from '../platform/types.ts'
import { AppContext, type AppCtx } from './appContext.ts'
import { repo } from './model.ts'
import { createTutor } from '../tutor/client.ts'

export function AppProvider({ platform, children }: { platform: Platform; children: ReactNode }) {
  const [value] = useState<AppCtx>(() => ({ platform, repo: repo(platform.store), tutor: createTutor(platform) }))
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}
