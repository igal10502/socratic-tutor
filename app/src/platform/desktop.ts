// Types for window.studydesk, the bridge electron/preload.cjs exposes in the desktop app.
import type { AskInput, ModelTier, StoreDoc, TaskName } from './types.ts'

export type ProviderId = 'claude' | 'gemini' | 'codex' | 'ollama'

export interface ProviderInfo {
  id: ProviderId
  name: string
  via: string
  plan: string
  kind: 'cli' | 'http'
  /** true, false, or 'model' (depends on the local model) */
  images: boolean | 'model'
  loginNote?: string
  site?: string
}

export interface TaskInfo {
  id: TaskName
  label: string
  hint: string
}

export interface ProviderStatus {
  found: boolean
  /** Installed and usable (for the local model: running with the model downloaded). */
  ready: boolean
  running?: boolean
  path?: string
  version?: string
  models?: string[]
  note?: string
  /** When a Test last passed (ms), or null. */
  verified: number | null
}

export interface ProviderConfig {
  command?: string
  model?: string
  url?: string
  args?: string[]
  models?: Record<ModelTier, string>
  extraArgs?: string[]
  /** Gemini only: run agy with --sandbox and no slash commands (default on). */
  safeMode?: boolean
  /** Local model only: allow a server address that isn't on this PC (default off). */
  allowRemote?: boolean
}

export interface DesktopSettings {
  providers: Record<ProviderId, ProviderConfig>
  routes: Record<TaskName, ProviderId>
  verified: Partial<Record<ProviderId, number>>
}

export interface CacheStats {
  entries: number
  bytes: number
  hits: number
  misses: number
}

export interface DesktopStatus {
  cache?: CacheStats
  tasks: TaskInfo[]
  providers: ProviderInfo[]
  status: Record<ProviderId, ProviderStatus>
  settings: DesktopSettings
}

export interface DesktopAiEvent {
  type: 'text' | 'progress'
  text?: string
  seconds?: number
  bytes?: number
}

export interface BackupResult {
  canceled?: boolean
  error?: string
  courses?: number
  files?: number
  bytes?: number
  path?: string
  replaced?: number
  safety?: string | null
}

export interface DesktopBridge {
  version: number
  store: {
    get(key: string): Promise<StoreDoc | null>
    put(key: string, doc: StoreDoc): Promise<void>
    delete(key: string): Promise<void>
    list(kind: string, prefix?: string): Promise<Array<[string, StoreDoc]>>
  }
  backup: {
    /** Asks where to save, then writes a .studydesk file of all courses and files. */
    export(): Promise<BackupResult>
    /** Asks for a .studydesk file and for confirmation, then restores it. */
    import(): Promise<BackupResult>
  }
  files: {
    upload(bytes: ArrayBuffer, contentType: string): Promise<{ id: string; url: string; sizeBytes: number; contentType: string }>
    load(id: string): Promise<ArrayBuffer>
    delete(id: string): Promise<void>
  }
  ai: {
    ask(
      id: string,
      input: AskInput,
      opts: {
        task?: TaskName
        tier?: ModelTier
        json?: boolean
        images?: Array<{ bytes: Uint8Array; ext: string }>
        effort?: 'low' | 'medium' | 'high'
        cache?: boolean | { gcTime?: number; refresh?: boolean }
      },
      onEvent?: (ev: DesktopAiEvent) => void,
    ): Promise<{ text: string; truncated: boolean; provider?: ProviderId; cached?: boolean }>
    visual(
      id: string,
      req: { title: string; explanation: string; extra?: string },
      onEvent?: (ev: DesktopAiEvent) => void,
    ): Promise<{ html: string; provider?: ProviderId }>
    host(html: string): Promise<string>
    cancel(id: string): void
    /** force: check again now instead of reusing a result from the last 30 s. */
    status(force?: boolean): Promise<DesktopStatus>
    clearCache(): Promise<CacheStats>
    saveSettings(patch: { providers?: Partial<Record<ProviderId, ProviderConfig>>; routes?: Partial<Record<TaskName, ProviderId>> }): Promise<DesktopSettings>
    /** Opens a PowerShell window that installs or signs in to one AI. */
    setup(provider: ProviderId, step: 'install' | 'login'): Promise<{ opened: boolean; script?: string; commands?: string[] }>
    test(id: string, provider: ProviderId, onEvent?: (ev: DesktopAiEvent) => void): Promise<{ text: string }>
  }
  openDataFolder(): Promise<string>
  updates: {
    state(): Promise<UpdateState & { current: string; supported: boolean; reason: string | null }>
    check(): Promise<UpdateState>
    download(): Promise<UpdateState>
    install(): Promise<boolean>
    onChange(fn: (s: UpdateState) => void): () => void
  }
}

export interface UpdateState {
  phase: 'idle' | 'checking' | 'available' | 'latest' | 'downloading' | 'ready' | 'error'
  /** The new version, when there is one. */
  version: string | null
  percent: number
  error: string | null
  notes: string | null
  checkedAt: number | null
}

declare global {
  interface Window {
    studydesk?: DesktopBridge
  }
}
