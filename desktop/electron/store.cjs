// Local data on disk: one JSON file per store key, plus atomic writes used by every
// file the app saves (store, AI settings, answer cache). Kept out of main.cjs so it can
// be tested without Electron (scripts/test-main.mjs).
'use strict'

const fsp = require('node:fs/promises')
const path = require('node:path')
const crypto = require('node:crypto')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * Write a file so readers never see half of it: write a temp file, then rename it over
 * the target. Each write gets its own temp name, so two saves of the same file at once
 * can't trip over each other. Windows can refuse the rename for a moment while another
 * program (antivirus, backup, search indexing) has the target open; retry briefly.
 */
async function writeAtomic(file, data, { retries = 6 } = {}) {
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`
  await fsp.writeFile(tmp, data)
  for (let attempt = 0; ; attempt++) {
    try {
      await fsp.rename(tmp, file)
      return
    } catch (e) {
      if (attempt < retries && (e.code === 'EPERM' || e.code === 'EBUSY' || e.code === 'EACCES')) {
        await sleep(15 * 2 ** attempt) // 15 ms … ~1 s in total
        continue
      }
      await fsp.rm(tmp, { force: true }).catch(() => {})
      throw e
    }
  }
}

/** Store keys contain characters Windows filenames can't hold (':'), so files are named by base64url. */
const keyToName = (key) => Buffer.from(key, 'utf8').toString('base64url') + '.json'
const nameToKey = (name) => Buffer.from(name.slice(0, -5), 'base64url').toString('utf8')

/** Run fn over items with at most `limit` at a time. */
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i], i)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return out
}

function createStore(dir) {
  const file = (key) => path.join(dir, keyToName(key))
  return {
    async get(key) {
      try {
        return JSON.parse(await fsp.readFile(file(key), 'utf8'))
      } catch {
        return null
      }
    },
    put: (key, doc) => writeAtomic(file(key), JSON.stringify(doc)),
    delete: (key) => fsp.rm(file(key), { force: true }),
    /**
     * [key, doc] pairs whose key starts with `<kind>_` (or with `prefix`, which must start
     * with it), sorted by key. Only matching files are read, several at a time.
     */
    async list(kind, prefix) {
      const want = typeof prefix === 'string' && prefix.startsWith(`${kind}_`) ? prefix : `${kind}_`
      const names = (await fsp.readdir(dir)).filter((n) => n.endsWith('.json') && nameToKey(n).startsWith(want))
      const rows = await mapLimit(names, 32, async (n) => {
        try {
          return [nameToKey(n), JSON.parse(await fsp.readFile(path.join(dir, n), 'utf8'))]
        } catch {
          return null // a file being replaced right now, or damaged: skip it
        }
      })
      return rows.filter(Boolean).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    },
  }
}

module.exports = { writeAtomic, createStore, keyToName, nameToKey, mapLimit }
