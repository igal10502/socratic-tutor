// Conversion code (Office renderers, PDF builder, fonts) loads only when needed.
import type { ConvertFn } from './upload.ts'

export const convertLazy: ConvertFn = (file, kind, onProgress) => import('../convert/index.ts').then((m) => m.convertToPdf(file, kind, onProgress))
