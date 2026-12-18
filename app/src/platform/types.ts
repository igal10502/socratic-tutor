// The Platform boundary (SPEC.md section 3). The rest of the app uses only this
// interface; claudePlatform.ts maps it onto window.claude, devPlatform.ts onto a
// local mock (IndexedDB + scripted replies, no network, no model).

export type ModelTier = 'quick' | 'default' | 'complex'

export interface ChatTurn {
  role: 'user' | 'assistant'
  content: string
}

/** A prompt string, or turns that start and end with a user turn. */
export type AskInput = string | ChatTurn[]

/** Which part of the app is asking; the desktop app routes each to the AI the user picked. */
export type TaskName = 'explain' | 'chat' | 'check' | 'organize' | 'read' | 'visuals'

export interface AskOptions {
  task?: TaskName
  /** Called with the WHOLE answer so far; assign it, never append. */
  onText?: (text: string) => void
  /** A new AbortController per call. */
  signal?: AbortSignal
  /** Page renders (JPEG/PNG/WebP/GIF). Not re-sent in later chat turns. */
  images?: Blob[]
  tier?: ModelTier
  /** Think less ('low') for faster first text; omitted = the platform's usual. */
  effort?: 'low' | 'medium' | 'high'
  /** false for chat turns and Regenerate; {gcTime} for the per-page vision pass. */
  cache?: boolean | { gcTime?: number; refresh?: boolean }
  /** Dev mock only: which scripted fixture answers. Ignored on claude.ai. */
  fixture?: string
}

export interface AskResult {
  text: string
  truncated: boolean
}

export interface AskLimits {
  maxPromptBytes: number
  images: { maxCount: number; maxInputBytes: number; mediaTypes: string[] } | null
}

/** A stored document. Values are plain JSON; treat every string as text, never markup. */
export type StoreDoc = Record<string, unknown>

/**
 * Per-user durable store. Keys are `<kind>_<rest>` (course_…, doc_…, page_…,
 * skill_…, attempt_…, mistake_…, review_…); the layout on claude.ai stays hidden here.
 */
export interface Store {
  get(key: string): Promise<StoreDoc | null>
  put(key: string, doc: StoreDoc): Promise<void>
  delete(key: string): Promise<void>
  /**
   * Every document whose key starts with `<kind>_`, as [key, doc] pairs sorted by key.
   * With `prefix` (which must start with `<kind>_`), only keys starting with it; a store
   * that can do that cheaply reads only those documents.
   */
  list(kind: string, prefix?: string): Promise<Array<[string, StoreDoc]>>
}

export interface StoredFile {
  id: string
  url: string
  sizeBytes: number
  contentType: string
}

export interface Files {
  upload(file: Blob): Promise<StoredFile>
  /** The file's bytes (for pdf.js). */
  load(id: string): Promise<ArrayBuffer>
  /** Only when the user deletes the document that owns the file. */
  delete(id: string): Promise<void>
}

export type CapabilityName = 'sample' | 'images' | 'db' | 'assets' | 'user'

export interface CapabilityState {
  available: boolean
  /** One line for the UI when unavailable (A-02). */
  reason?: string
}

/** Animated visuals drawn by Gemini (desktop app only). The HTML runs in a locked iframe. */
export interface Visuals {
  generate(
    req: { title: string; explanation: string; extra?: string },
    opts?: { signal?: AbortSignal; onProgress?: (p: { seconds: number; bytes: number }) => void },
  ): Promise<{ html: string }>
  /** A URL that shows the HTML in its own locked-down origin. */
  host(html: string): Promise<string>
}

/** How big a file may be in this edition. */
export interface FileLimits {
  /** A stored PDF (also a PDF made from another format). */
  pdfBytes: number
  /** A PowerPoint, Word, image or text file before it is turned into a PDF. */
  convertBytes: number
  /** Why the limit is what it is, for messages (empty if there's nothing to explain). */
  why: string
}

export const WEB_FILE_LIMITS: FileLimits = { pdfBytes: 20 * 1024 * 1024, convertBytes: 60 * 1024 * 1024, why: 'claude.ai’s storage limit' }
export const DESKTOP_FILE_LIMITS: FileLimits = { pdfBytes: 200 * 1024 * 1024, convertBytes: 300 * 1024 * 1024, why: '' }

export interface Platform {
  fileLimits: FileLimits
  kind: 'claude' | 'dev' | 'desktop'
  /** Present only where a visual generator is connected (the desktop app). */
  visuals?: Visuals
  capabilities: Record<CapabilityName, CapabilityState>
  ask(input: AskInput, opts?: AskOptions): Promise<AskResult>
  askJson(input: AskInput, opts?: AskOptions): Promise<unknown>
  limits(): Promise<AskLimits | null>
  store: Store
  files: Files
  userId(): string | null
}

/**
 * The one rejection shape for every Platform call. `code` is the runtime's code
 * where there is one (SPEC.md 4.1), or one of the platform codes below.
 */
export interface PlatformError {
  code: string
  message: string
  /** Partial answer that may stay on screen (sample errors). */
  text?: string
  /** 'usage_limit' on rate_limited when the viewer hit their Claude usage limit. */
  reason?: string
}

/** Codes this layer adds on top of the runtime's own. */
export const PLATFORM_CODES = {
  /** The capability resolved to null in this view. */
  unavailable: 'unavailable',
  /** A load did not answer within 10 s. */
  timeout: 'timeout',
  /** File bytes could not be loaded. */
  fileUnavailable: 'file_unavailable',
} as const
