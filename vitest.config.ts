// One test run for the shared app code (app/src) and the web edition's check page.
// Desktop-only main-process checks run with `npm run test:main -w desktop` and
// `npm run test:bridge -w desktop`.
import react from '@vitejs/plugin-react'
import { configDefaults, defineConfig } from 'vitest/config'

// pdf.js 6 needs browser features Node.js doesn't have yet (Math.sumPrecise, bundled
// standard fonts), so these run only with `npm run test:pdf` (informational).
const PDF_TESTS = ['app/src/convert/pdfBuilder.test.ts', 'app/src/ingest/extract.test.ts']

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    setupFiles: ['./app/src/test/setup.ts'],
    include: ['app/src/**/*.test.{ts,tsx}', 'artifact/check/**/*.test.ts'],
    exclude: [...configDefaults.exclude, ...(process.env.STUDYDESK_PDF_TESTS ? [] : PDF_TESTS)],
  },
})
