import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'
import { assetFileNames, publishBudget } from './vite.shared.ts'

const outDir = fileURLToPath(new URL('./dist', import.meta.url))

// The app (published as a multi-file artifact from dist/). `npm run dev` serves it
// without window.claude, so the dev mock platform answers every call.
export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), publishBudget(outDir)],
  server: {
    port: 5174,
    // The tutor prompt is read at build time from ../backend/prompts (SPEC.md 2.3).
    fs: { allow: ['..'] },
  },
  // Pre-bundle pdf.js up front so the dev server doesn't reload the page the first
  // time a reader or the ingest worker imports it.
  optimizeDeps: {
    include: [
      'pdfjs-dist',
      'pdfjs-dist/build/pdf.worker.min.mjs',
      'react-pdf',
      'mermaid',
      'katex',
      'marked',
      'dompurify',
      'highlight.js/lib/core',
      'pptx-preview',
      'docx-preview',
      'modern-screenshot',
      'pdf-lib',
      '@pdf-lib/fontkit',
      'jszip',
      // dev/officeFixtures.ts only (devDependencies, never in the build)
      'docx',
      'pptxgenjs',
    ],
  },
  build: {
    outDir,
    emptyOutDir: true,
    rollupOptions: { output: { assetFileNames } },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}', 'check/**/*.test.ts'],
  },
})
