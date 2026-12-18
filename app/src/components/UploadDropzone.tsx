// Copied from frontend/src/components/UploadDropzone.tsx; the size limits come from the platform
// (assets cap, SPEC.md 4.3), PowerPoint, Word, images and text are accepted too
// (converted to PDF in the browser), and a `disabledReason` replaces the zone (A-02).
import { useRef, useState, type DragEvent } from 'react'
import { ACCEPT } from '../convert/detect.ts'
import { useApp } from '../lib/appContext.ts'

interface Props {
  onFiles: (files: File[]) => void
  busy?: boolean
  disabledReason?: string
}

/** F-01: drag-and-drop (or click to choose) one or more files. Unsupported ones are passed on and rejected with a reason. */
export function UploadDropzone({ onFiles, busy, disabledReason }: Props) {
  const { platform } = useApp()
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
      aria-label="Add files"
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
      <p className="font-medium">{busy ? 'Adding files…' : 'Drop files here or click to choose'}</p>
      <p className="mt-1 text-sm text-slate-500">
        PDF, PowerPoint (.pptx), Word (.docx), images, text or Markdown · up to 300 pages and {Math.round(platform.fileLimits.pdfBytes / 1024 / 1024)} MB each
      </p>
      <p className="mt-0.5 text-xs text-slate-500">
        {platform.kind === 'desktop'
          ? 'Other formats are turned into a PDF in the app; keep StudyDesk open while that runs.'
          : 'Other formats are turned into a PDF in your browser; keep this tab open while that runs.'}
      </p>
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT}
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
