// Types for window.studydesk, the bridge electron/preload.cjs exposes in the desktop app.
import type { AskInput, ModelTier, StoreDoc } from './types.ts'

export interface DesktopCliStatus {
  found: boolean
  path?: string
  version?: string
}

export interface DesktopSettings {
  claude: { command: string; models: Record<ModelTier, string>; extraArgs: string[] }
  gemini: { command: string; args: string[]; promptVia: 'arg' | 'stdin' }
}

export interface DesktopAiEvent {
  type: 'text' | 'progress'
  text?: string
  seconds?: number
  bytes?: number
}

export interface DesktopBridge {
  version: number
  store: {
    get(key: string): Promise<StoreDoc | null>
    put(key: string, doc: StoreDoc): Promise<void>
    delete(key: string): Promise<void>
    list(kind: string): Promise<Array<[string, StoreDoc]>>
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
      opts: { tier?: ModelTier; json?: boolean; images?: Array<{ bytes: Uint8Array; ext: string }> },
      onEvent?: (ev: DesktopAiEvent) => void,
    ): Promise<{ text: string; truncated: boolean }>
    visual(
      id: string,
      req: { title: string; explanation: string; extra?: string },
      onEvent?: (ev: DesktopAiEvent) => void,
    ): Promise<{ html: string }>
    host(html: string): Promise<string>
    cancel(id: string): void
    status(): Promise<{ claude: DesktopCliStatus; gemini: DesktopCliStatus; settings: DesktopSettings }>
    saveSettings(patch: Partial<DesktopSettings>): Promise<DesktopSettings>
  }
  openDataFolder(): Promise<string>
}

declare global {
  interface Window {
    studydesk?: DesktopBridge
  }
}
