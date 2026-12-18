// Minimal types for the artifact runtime (`window.claude`), runtime contract 0.2.101.
// Only the members StudyDesk uses. Only code in src/platform/ and check/ may touch
// window.claude; everything else goes through the Platform interface (types.ts).

export interface RawSampleTextUpdate {
  text: string
  delta: string
}

export interface RawSampleMessage {
  role: 'user' | 'assistant'
  content: string
}

export type RawSampleInput = string | RawSampleMessage[]

export interface RawSampleOptions {
  onText?: (update: RawSampleTextUpdate) => void
  signal?: AbortSignal
  images?: Blob | Blob[]
  modelTier?: 'quick' | 'default' | 'complex'
  /** How much Claude thinks first (contract: sample options). */
  effort?: 'low' | 'medium' | 'high'
  cache?: boolean | { gcTime?: number; refresh?: boolean }
}

export interface RawSampleLimits {
  maxPromptBytes: number
  images?: { maxCount: number; maxInputBytes: number; mediaTypes: string[] }
  tools?: { maxCount: number }
  modelTiers?: string[]
}

export interface RawSample {
  (input: RawSampleInput, options?: RawSampleOptions): Promise<{
    text: string
    truncated: boolean
    modelTierApplied?: string
  }>
  json<T = unknown>(input: RawSampleInput, options?: RawSampleOptions): Promise<T>
  limits(): Promise<RawSampleLimits>
}

export interface RawDocSnapshot {
  id: string
  exists: boolean
  data(): Record<string, unknown> | undefined
  metadata: { fromCache: boolean; hasPendingWrites: boolean }
}

export interface RawQuerySnapshot {
  docs: RawDocSnapshot[]
  size: number
  empty: boolean
  metadata: { fromCache: boolean; hasPendingWrites: boolean }
}

export interface RawQuery {
  where(field: string, op: string, value: unknown): RawQuery
  orderBy(field: string, dir?: 'asc' | 'desc'): RawQuery
  limit(n: number): RawQuery
  get(): Promise<RawQuerySnapshot>
  onSnapshot(next: (s: RawQuerySnapshot) => void, error?: (e: unknown) => void): () => void
}

export interface RawDocRef {
  id: string
  path: string
  get(): Promise<RawDocSnapshot>
  set(data: Record<string, unknown>): Promise<void>
  update(data: Record<string, unknown>): Promise<void>
  delete(): Promise<void>
  onSnapshot(next: (s: RawDocSnapshot) => void, error?: (e: unknown) => void): () => void
  collection(path: string): RawCollectionRef
}

export interface RawCollectionRef extends RawQuery {
  path: string
  doc(id?: string): RawDocRef
}

export interface RawDb {
  doc(path: string): RawDocRef
  collection(path: string): RawCollectionRef
}

export interface RawUploadResult {
  id: string
  url: string
  sizeBytes: number
  contentType: string
}

export interface RawAssets {
  upload(blob: Blob, options?: { type?: string }): Promise<RawUploadResult>
  list(): Promise<{ assets: RawUploadResult[]; usage: Record<string, number> }>
  delete(ref: string): Promise<{ deleted: boolean }>
}

export interface RawUser {
  id(): Promise<string | null>
  isOwner(): Promise<boolean>
  canEdit(): Promise<boolean>
  can(name: string): Promise<boolean | null>
}

export interface RawCapabilityMap {
  sample: RawSample
  db: RawDb
  assets: RawAssets
  user: RawUser
}

export interface ClaudeRuntime {
  use<K extends keyof RawCapabilityMap>(name: K): Promise<RawCapabilityMap[K] | null>
}

declare global {
  interface Window {
    claude?: ClaudeRuntime
  }
}
