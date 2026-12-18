// Backup and restore of your courses: one .studydesk file (a zip) holding the store
// records (courses, documents, notes, progress) and the uploaded files.
// Kept free of Electron so it can be tested on its own (scripts/test-main.mjs).
//
// A backup file is treated as untrusted when it is read: only entries with the exact
// names StudyDesk writes are used, sizes are capped, JSON must parse, and nothing is
// written into your data folder until the whole file has been checked.
'use strict'

const fs = require('node:fs')
const fsp = require('node:fs/promises')
const path = require('node:path')
const crypto = require('node:crypto')
const { pipeline } = require('node:stream/promises')
const yazl = require('yazl')
const yauzl = require('yauzl')
const { writeAtomic } = require('./store.cjs')

const FORMAT = 1
const MANIFEST = 'manifest.json'
const STORE_ENTRY = /^store\/([A-Za-z0-9_-]{1,400}\.json)$/
const FILE_ENTRY = /^files\/([a-f0-9]{32})$/
const TYPE_ENTRY = /^files\/([a-f0-9]{32})\.type$/
const STORE_NAME = /^[A-Za-z0-9_-]{1,400}\.json$/
const FILE_ID = /^[a-f0-9]{32}$/
const SAFE_FILE_TYPES = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'text/plain'])

const LIMITS = {
  record: 64 * 1024 * 1024, // one store record
  file: 1024 * 1024 * 1024, // one uploaded file (the app allows 300 MB; leave room)
  total: 50 * 1024 * 1024 * 1024, // the whole backup, unpacked
  entries: 200_000,
}

const keyOf = (name) => Buffer.from(name.slice(0, -5), 'base64url').toString('utf8')
const isCourse = (name) => keyOf(name).startsWith('course_')

class BackupError extends Error {}

/** Write `out` (a .studydesk file) from the store and files folders. */
async function exportBackup({ storeDir, filesDir, out, appVersion = '' }) {
  const storeNames = (await fsp.readdir(storeDir)).filter((n) => STORE_NAME.test(n)).sort()
  const ids = (await fsp.readdir(filesDir)).filter((n) => FILE_ID.test(n)).sort()
  const zip = new yazl.ZipFile()
  const tmp = `${out}.${crypto.randomBytes(6).toString('hex')}.tmp`
  const done = pipeline(zip.outputStream, fs.createWriteStream(tmp))

  let records = 0
  let files = 0
  try {
    for (const n of storeNames) {
      let data
      try {
        data = await fsp.readFile(path.join(storeDir, n))
        JSON.parse(data.toString('utf8'))
      } catch {
        continue // being replaced right now, or damaged: leave it out
      }
      zip.addBuffer(data, `store/${n}`, { compress: true })
      records++
    }
    for (const id of ids) {
      const file = path.join(filesDir, id)
      let st
      try {
        st = await fsp.stat(file)
      } catch {
        continue
      }
      // PDFs are already compressed; storing them as-is is much faster.
      zip.addReadStream(fs.createReadStream(file), `files/${id}`, { compress: false, size: st.size })
      const type = await fsp.readFile(`${file}.type`, 'utf8').catch(() => 'application/pdf')
      zip.addBuffer(Buffer.from(type.trim()), `files/${id}.type`)
      files++
    }
    const manifest = {
      app: 'StudyDesk',
      format: FORMAT,
      appVersion,
      createdAt: new Date().toISOString(),
      courses: storeNames.filter(isCourse).length,
      records,
      files,
    }
    zip.addBuffer(Buffer.from(JSON.stringify(manifest, null, 2)), MANIFEST)
    zip.end()
    await done
    await fsp.rename(tmp, out)
    const size = (await fsp.stat(out)).size
    return { courses: manifest.courses, records, files, bytes: size }
  } catch (e) {
    zip.outputStream.destroy()
    await done.catch(() => {})
    await fsp.rm(tmp, { force: true }).catch(() => {})
    throw e
  }
}

const openZip = (file) =>
  new Promise((resolve, reject) =>
    yauzl.open(file, { lazyEntries: true, autoClose: false, strictFileNames: true, validateEntrySizes: true }, (err, zip) =>
      err ? reject(new BackupError('This is not a StudyDesk backup file (it could not be opened as one).')) : resolve(zip),
    ),
  )

const entryStream = (zip, entry) =>
  new Promise((resolve, reject) => zip.openReadStream(entry, (err, s) => (err ? reject(err) : resolve(s))))

async function readEntry(zip, entry, max) {
  if (entry.uncompressedSize > max) throw new BackupError(`${entry.fileName} is too large.`)
  const chunks = []
  let n = 0
  for await (const c of await entryStream(zip, entry)) {
    n += c.length
    if (n > max) throw new BackupError(`${entry.fileName} is too large.`)
    chunks.push(c)
  }
  return Buffer.concat(chunks)
}

/** List and check every entry; returns what the backup holds without unpacking it. */
async function scan(zip) {
  const entries = []
  let total = 0
  await new Promise((resolve, reject) => {
    zip.on('entry', (e) => {
      entries.push(e)
      total += e.uncompressedSize
      if (entries.length > LIMITS.entries || total > LIMITS.total) return reject(new BackupError('This backup is too large to restore.'))
      zip.readEntry()
    })
    zip.on('end', resolve)
    zip.on('error', () => reject(new BackupError('This backup file is damaged.')))
    zip.readEntry()
  })
  const manifestEntry = entries.find((e) => e.fileName === MANIFEST)
  if (!manifestEntry) throw new BackupError('This is not a StudyDesk backup file.')
  let manifest
  try {
    manifest = JSON.parse((await readEntry(zip, manifestEntry, 1024 * 1024)).toString('utf8'))
  } catch (e) {
    throw e instanceof BackupError ? e : new BackupError('This backup file is damaged.')
  }
  if (manifest?.app !== 'StudyDesk' || typeof manifest.format !== 'number') throw new BackupError('This is not a StudyDesk backup file.')
  if (manifest.format > FORMAT) throw new BackupError('This backup was made by a newer StudyDesk. Update the app, then restore it.')

  const records = []
  const files = new Map()
  for (const e of entries) {
    let m
    if ((m = STORE_ENTRY.exec(e.fileName))) {
      if (e.uncompressedSize > LIMITS.record) throw new BackupError('A record in this backup is too large.')
      records.push({ name: m[1], entry: e })
    } else if ((m = FILE_ENTRY.exec(e.fileName))) {
      if (e.uncompressedSize > LIMITS.file) throw new BackupError('A file in this backup is too large.')
      files.set(m[1], { ...files.get(m[1]), entry: e })
    } else if ((m = TYPE_ENTRY.exec(e.fileName))) {
      files.set(m[1], { ...files.get(m[1]), typeEntry: e })
    } // anything else (folders, other names) is ignored
  }
  return {
    manifest,
    records,
    files: [...files].filter(([, f]) => f.entry).map(([id, f]) => ({ id, ...f })),
    courses: records.filter((r) => isCourse(r.name)).length,
  }
}

/** What a backup holds, for the "Restore N courses?" question. */
async function inspectBackup(file) {
  const zip = await openZip(file)
  try {
    const s = await scan(zip)
    return { courses: s.courses, records: s.records.length, files: s.files.length, createdAt: s.manifest.createdAt ?? null }
  } finally {
    zip.close()
  }
}

/**
 * Restore a backup into the store and files folders.
 * - Records and files from the backup are added; records that exist in both are replaced
 *   by the backup's copy. Anything only on this PC is kept.
 * - Before anything is replaced, the records about to be replaced are saved to a
 *   "before-restore" backup in `safetyDir` (which can itself be restored to undo).
 * - Everything is unpacked into a temporary folder and checked first; only then is it
 *   moved into place.
 */
async function importBackup({ file, storeDir, filesDir, safetyDir, appVersion = '' }) {
  const zip = await openZip(file)
  const work = path.join(path.dirname(storeDir), `restore-${crypto.randomBytes(6).toString('hex')}`)
  try {
    const s = await scan(zip)
    await fsp.mkdir(path.join(work, 'store'), { recursive: true })
    await fsp.mkdir(path.join(work, 'files'), { recursive: true })

    for (const r of s.records) {
      const data = await readEntry(zip, r.entry, LIMITS.record)
      try {
        JSON.parse(data.toString('utf8'))
      } catch {
        throw new BackupError('A record in this backup is damaged.')
      }
      await fsp.writeFile(path.join(work, 'store', r.name), data)
    }
    for (const f of s.files) {
      let type = 'application/pdf'
      if (f.typeEntry) {
        const t = (await readEntry(zip, f.typeEntry, 200)).toString('utf8').trim()
        if (SAFE_FILE_TYPES.has(t)) type = t
      }
      await pipeline(await entryStream(zip, f.entry), fs.createWriteStream(path.join(work, 'files', f.id)))
      await fsp.writeFile(path.join(work, 'files', `${f.id}.type`), type)
    }

    // Keep a copy of what is about to be replaced.
    const replaced = []
    for (const r of s.records) if (fs.existsSync(path.join(storeDir, r.name))) replaced.push(r.name)
    let safety = null
    if (replaced.length) {
      await fsp.mkdir(safetyDir, { recursive: true })
      safety = path.join(safetyDir, `before-restore-${new Date().toISOString().replace(/[:.]/g, '-')}.studydesk`)
      const keep = path.join(work, 'safety-store')
      await fsp.mkdir(keep)
      for (const n of replaced) await fsp.copyFile(path.join(storeDir, n), path.join(keep, n))
      const empty = path.join(work, 'safety-files')
      await fsp.mkdir(empty)
      await exportBackup({ storeDir: keep, filesDir: empty, out: safety, appVersion })
      await pruneSafety(safetyDir, 10)
    }

    // Move into place: files first, so no record ever points at a missing file.
    let addedFiles = 0
    for (const f of s.files) {
      const dest = path.join(filesDir, f.id)
      if (!fs.existsSync(dest)) {
        await moveFile(path.join(work, 'files', f.id), dest)
        addedFiles++
      }
      await moveFile(path.join(work, 'files', `${f.id}.type`), `${dest}.type`)
    }
    for (const r of s.records) await writeAtomic(path.join(storeDir, r.name), await fsp.readFile(path.join(work, 'store', r.name)))

    return { courses: s.courses, records: s.records.length, replaced: replaced.length, files: s.files.length, addedFiles, safety }
  } finally {
    zip.close()
    await fsp.rm(work, { recursive: true, force: true }).catch(() => {})
  }
}

async function moveFile(from, to) {
  try {
    await fsp.rename(from, to)
  } catch (e) {
    if (e.code !== 'EXDEV') throw e
    await fsp.copyFile(from, to)
    await fsp.rm(from, { force: true })
  }
}

/** Keep only the newest `keep` before-restore backups. */
async function pruneSafety(dir, keep) {
  const names = (await fsp.readdir(dir)).filter((n) => n.startsWith('before-restore-') && n.endsWith('.studydesk')).sort()
  for (const n of names.slice(0, Math.max(0, names.length - keep))) await fsp.rm(path.join(dir, n), { force: true })
}

module.exports = { exportBackup, inspectBackup, importBackup, BackupError, LIMITS }
