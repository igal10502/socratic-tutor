// A 10-cell level bar, 2 cells per level (the skill's skill-map format).
export function Bar({ level }: { level: number }) {
  const cells = Math.max(0, Math.min(10, Math.round(level * 2)))
  return (
    <span className="font-mono text-xs tracking-tighter text-indigo-600 dark:text-indigo-400" aria-label={`Level ${level} of 5`}>
      {'█'.repeat(cells)}
      <span className="text-slate-300 dark:text-slate-600">{'░'.repeat(10 - cells)}</span>
    </span>
  )
}
