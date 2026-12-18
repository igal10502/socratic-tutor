import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'
import { defineConfig } from 'vitest/config'
import { assetFileNames } from './vite.shared.ts'

const outDir = fileURLToPath(new URL('./dist', import.meta.url))

// The app, built into dist/ for the Electron window. `npm run dev` serves it in a
// browser without the desktop bridge, so the dev mock platform answers every call.
// The built app runs in the Electron window; lock it down with a CSP (not in dev,
// where Vite needs inline scripts). Gemini visuals load from app://visual/ in a sandboxed frame.
const CSP =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data: blob: app:; font-src 'self' data:; connect-src 'self' data: blob: app:; " +
  "worker-src 'self' blob:; frame-src app:; object-src 'none'; base-uri 'none'"

const desktopCsp: Plugin = {
  name: 'studydesk-desktop-csp',
  apply: 'build',
  transformIndexHtml: (html) =>
    html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
}

const PDF_TESTS = ['src/convert/pdfBuilder.test.ts', 'src/ingest/extract.test.ts']

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), desktopCsp],
  server: {
    port: 5174,
    // The tutor prompt is read at build time from ../prompts (SPEC.md 2.3).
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
    // pdf.js 6 needs browser features Node.js doesn't have yet (Math.sumPrecise, bundled
    // standard fonts), so these two run only with `npm run test:pdf` (informational).
    exclude: process.env.STUDYDESK_PDF_TESTS ? [] : PDF_TESTS,
  },
})
