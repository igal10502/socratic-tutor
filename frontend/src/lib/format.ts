export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** Whole days from `today` to an ISO date (YYYY-MM-DD); negative if past. */
export function daysUntil(isoDate: string, today: Date = new Date()): number {
  const [y, m, d] = isoDate.split('-').map(Number)
  const target = Date.UTC(y, m - 1, d)
  const now = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())
  return Math.round((target - now) / 86_400_000)
}

export function examCountdown(isoDate: string | null, today?: Date): string | null {
  if (!isoDate) return null
  const days = daysUntil(isoDate, today)
  if (days > 1) return `Exam in ${days} days`
  if (days === 1) return 'Exam tomorrow'
  if (days === 0) return 'Exam today'
  return 'Exam passed'
}

export function relativeTime(iso: string | null, now: Date = new Date()): string {
  if (!iso) return 'never'
  const then = new Date(iso.endsWith('Z') || iso.includes('+') ? iso : `${iso}Z`)
  const mins = Math.round((now.getTime() - then.getTime()) / 60_000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins} min ago`
  const hours = Math.round(mins / 60)
  if (hours < 24) return `${hours} h ago`
  const days = Math.round(hours / 24)
  return days === 1 ? 'yesterday' : `${days} days ago`
}

export const clamp = (n: number, min: number, max: number) => Math.min(Math.max(n, min), max)
