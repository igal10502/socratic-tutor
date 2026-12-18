// Build settings shared by the app (vite.config.ts) and the platform check page
// (vite.check.config.ts). The published artifact is a folder of plain files, so:
//   - base './' keeps every URL relative to index.html,
//   - nothing is loaded from a CDN (everything is bundled),
//   - the pdf.js worker (.mjs in node_modules) is emitted as .js so the artifact
//     host serves it with a JavaScript content type,
//   - the output must stay inside the publish budget (SPEC.md section 4.4).
import { readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import type { Plugin } from 'vite'

export function assetFileNames(info: { names?: string[]; name?: string }): string {
  const name = info.names?.[0] ?? info.name ?? ''
  if (name.endsWith('.mjs')) return 'assets/[name]-[hash].js'
  return 'assets/[name]-[hash][extname]'
}

export const MAX_FILE_BYTES = 16 * 1024 * 1024
export const MAX_TOTAL_BYTES = 30 * 1024 * 1024

function listFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? listFiles(path) : [path]
  })
}

/** Fails the build when one file is over 16 MiB or the folder is over 30 MiB. */
export function publishBudget(outDir: string): Plugin {
  return {
    name: 'studydesk-publish-budget',
    apply: 'build',
    closeBundle() {
      let total = 0
      for (const file of listFiles(outDir)) {
        const size = statSync(file).size
        total += size
        if (size > MAX_FILE_BYTES) {
          throw new Error(`${relative(outDir, file)} is ${size} bytes, over the 16 MiB per-file limit`)
        }
      }
      if (total > MAX_TOTAL_BYTES) {
        throw new Error(`${outDir} is ${total} bytes, over the 30 MiB total limit`)
      }
    },
  }
}
