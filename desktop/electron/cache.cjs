// Answer cache for AI requests the app marks as reusable (spec.cache): the figures on a
// page, a page's explanation, step-throughs. A repeat request is answered instantly from
// disk and costs no AI usage. "Regenerate" always asks again (cache off or refresh).
//
// One JSON file per answer in <userData>/ai-cache, named by a SHA-256 of everything that
// shapes the answer: which AI and its settings, model tier, effort, JSON mode, the full
// prompt and the page images. Change any of these and it's a different entry.
'use strict'

const fs = require('node:fs')
const fsp = require('node:fs/promises')
const path = require('node:path')
const crypto = require('node:crypto')

const DAY = 24 * 60 * 60 * 1000

class AnswerCache {
  constructor(dir, { maxEntries = 800, maxBytes = 80 * 1024 * 1024, defaultTtlMs = 7 * DAY } = {}) {
    this.dir = dir
    this.maxEntries = maxEntries
    this.maxBytes = maxBytes
    this.defaultTtlMs = defaultTtlMs
    this.hits = 0
    this.misses = 0
    fs.mkdirSync(dir, { recursive: true })
  }

  /** A stable key for a request. parts: {provider, cfg, tier, effort, json, prompt, images} */
  static key(parts) {
    const h = crypto.createHash('sha256')
    h.update(JSON.stringify([parts.provider, parts.cfg ?? null, parts.tier ?? 'default', parts.effort ?? null, !!parts.json]))
    h.update('\0')
    h.update(parts.prompt)
    for (const img of parts.images ?? []) {
      h.update('\0img\0')
      h.update(Buffer.from(img.bytes))
    }
    return h.digest('hex')
  }

  /** How long to keep an answer, from the app's cache option. 0 = don't cache. */
  ttlFor(cacheOpt) {
    if (!cacheOpt) return 0
    if (typeof cacheOpt === 'object' && typeof cacheOpt.gcTime === 'number' && cacheOpt.gcTime > 0) return cacheOpt.gcTime
    return this.defaultTtlMs
  }

  file(key) {
    if (!/^[a-f0-9]{64}$/.test(key)) throw new Error('bad cache key')
    return path.join(this.dir, `${key}.json`)
  }

  async get(key) {
    try {
      const rec = JSON.parse(await fsp.readFile(this.file(key), 'utf8'))
      if (!rec || typeof rec.text !== 'string' || rec.expires < Date.now()) {
        this.misses++
        return null
      }
      this.hits++
      // Touch, so pruning removes the least recently used answers first.
      fsp.utimes(this.file(key), new Date(), new Date()).catch(() => {})
      return { text: rec.text, truncated: !!rec.truncated, provider: rec.provider }
    } catch {
      this.misses++
      return null
    }
  }

  async has(key) {
    try {
      await fsp.access(this.file(key))
      return true
    } catch {
      return false
    }
  }

  async set(key, value, ttlMs) {
    if (!ttlMs || !value?.text || value.truncated) return
    const rec = { text: value.text, truncated: false, provider: value.provider, expires: Date.now() + ttlMs, at: Date.now() }
    const f = this.file(key)
    const tmp = `${f}.${process.pid}.tmp`
    await fsp.writeFile(tmp, JSON.stringify(rec))
    await fsp.rename(tmp, f)
  }

  /** Drop expired answers, then the least recently used ones over the size limits. */
  prune() {
    let files
    try {
      files = fs.readdirSync(this.dir).filter((n) => n.endsWith('.json'))
    } catch {
      return { removed: 0, kept: 0 }
    }
    const now = Date.now()
    let removed = 0
    const live = []
    for (const name of files) {
      const p = path.join(this.dir, name)
      try {
        const st = fs.statSync(p)
        const rec = JSON.parse(fs.readFileSync(p, 'utf8'))
        if (!rec || rec.expires < now) {
          fs.rmSync(p, { force: true })
          removed++
        } else live.push({ p, size: st.size, used: st.mtimeMs })
      } catch {
        fs.rmSync(p, { force: true })
        removed++
      }
    }
    live.sort((a, b) => b.used - a.used) // newest first
    let bytes = 0
    const kept = []
    for (const f of live) {
      if (kept.length < this.maxEntries && bytes + f.size <= this.maxBytes) {
        kept.push(f)
        bytes += f.size
      } else {
        fs.rmSync(f.p, { force: true })
        removed++
      }
    }
    return { removed, kept: kept.length, bytes }
  }

  clear() {
    for (const name of fs.readdirSync(this.dir)) fs.rmSync(path.join(this.dir, name), { force: true })
    this.hits = 0
    this.misses = 0
  }

  stats() {
    let entries = 0
    let bytes = 0
    try {
      for (const name of fs.readdirSync(this.dir)) {
        if (!name.endsWith('.json')) continue
        entries++
        bytes += fs.statSync(path.join(this.dir, name)).size
      }
    } catch {
      // empty
    }
    return { entries, bytes, hits: this.hits, misses: this.misses }
  }
}

module.exports = { AnswerCache }
