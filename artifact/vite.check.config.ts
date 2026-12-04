import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import { assetFileNames, publishBudget } from './vite.shared.ts'

const outDir = fileURLToPath(new URL('./dist-check', import.meta.url))

// The platform check page (A-04): check/index.html -> dist-check/, published on its
// own as a multi-file artifact to verify the runtime facts in SPEC.md section 4.
export default defineConfig({
  root: fileURLToPath(new URL('./check', import.meta.url)),
  base: './',
  plugins: [publishBudget(outDir)],
  server: { port: 5175 },
  build: {
    outDir,
    emptyOutDir: true,
    rollupOptions: { output: { assetFileNames } },
  },
})
