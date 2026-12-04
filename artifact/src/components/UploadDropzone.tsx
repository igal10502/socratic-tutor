// Copied from frontend/src/components/UploadDropzone.tsx; the limit is 20 MB here
// (assets cap, SPEC.md 4.3) and a `disabledReason` replaces the zone (A-02).
import { useRef, useState, type DragEvent } from 'react'

interface Props {
  onFiles: (files: File[]) => void
  busy?: boolean
  disabledReason?: string
}

/** F-01: drag-and-drop (or click to choose) one or more PDFs. Non-PDFs are passed on and rejected with a reason. */
export function UploadDropzone({ onFiles, busy, disabledReason }: Props) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)

  if (disabledReason) {
    return (
      <div className="rounded-xl border-2 border-dashed border-slate-300 px-6 py-6 text-center text-sm text-slate-500 dark:border-slate-700">
        {disabledReason}
      </div>
    )
  }

  const take = (list: FileList | null) => {
    const files = Array.from(list ?? [])
    if (files.length) onFiles(files)
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setOver(false)
    if (!busy) take(e.dataTransfer.files)
  }

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label="Upload PDFs"
      aria-disabled={busy || undefined}
      data-testid="dropzone"
      onClick={() => !busy && inputRef.current?.click()}
      onKeyDown={(e) => {
        if ((e.key === 'Enter' || e.key === ' ') && !busy) {
          e.preventDefault()
          inputRef.current?.click()
        }
      }}
      onDragOver={(e) => {
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
      className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-8 text-center transition-colors ${
        over
          ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-500/10'
          : 'border-slate-300 hover:border-slate-400 dark:border-slate-700 dark:hover:border-slate-600'
      } ${busy ? 'cursor-wait opacity-60' : ''}`}
    >
      <p className="font-medium">{busy ? 'Adding PDFs…' : 'Drop PDFs here or click to choose'}</p>
      <p className="mt-1 text-sm text-slate-500">
        Lecture slides, textbook chapters, lab specs, past exams · up to 20 MB and 300 pages each
      </p>
      <input
        ref={inputRef}
        type="file"
        accept="application/pdf,.pdf"
        multiple
        hidden
        data-testid="file-input"
        onChange={(e) => {
          take(e.target.files)
          e.target.value = ''
        }}
      />
    </div>
  )
}
