// Tests for main-process code that runs without a window: local storage, atomic writes
// and the IPC sender check. No Electron needed (a tiny stand-in is used for ipc.cjs).
// Run: npm run test:main
import assert from 'node:assert/strict'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import Module, { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { writeAtomic, createStore, keyToName, nameToKey } = require('../electron/store.cjs')
const ok = (m) => console.log('ok  ' + m)
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sd-main-'))

// --- atomic writes ---
const f = path.join(dir, 'race.json')
let rejected = 0
for (let i = 0; i < 100; i++) {
  const r = await Promise.allSettled([
    writeAtomic(f, JSON.stringify({ v: 'a'.repeat(5000) })),
    writeAtomic(f, JSON.stringify({ v: 'b'.repeat(5000) })),
    writeAtomic(f, JSON.stringify({ v: 'c'.repeat(5000) })),
  ])
  rejected += r.filter((x) => x.status === 'rejected').length
  JSON.parse(await fsp.readFile(f, 'utf8')) // never half-written
}
assert.equal(rejected, 0)
assert.deepEqual(fs.readdirSync(dir).filter((n) => n.endsWith('.tmp')), [])
ok('300 simultaneous saves of one file: none fail, none corrupt, no temp files left')

// Windows: the target is briefly locked (antivirus, indexing) -> retried, then succeeds.
const realRename = fsp.rename
let locked = 2
fsp.rename = async (...a) => {
  if (locked-- > 0) throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' })
  return realRename(...a)
}
await writeAtomic(path.join(dir, 'locked.json'), '{"ok":true}')
fsp.rename = realRename
assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'locked.json'), 'utf8')), { ok: true })
ok('a briefly locked file (EPERM) is retried and saved')

// A failure that isn't a lock still fails, and leaves no temp file behind.
await assert.rejects(writeAtomic(path.join(dir, 'no-such-dir', 'x.json'), '{}'))
ok('other write errors are reported, not retried forever')

// --- store ---
const storeDir = path.join(dir, 'store')
fs.mkdirSync(storeDir)
const store = createStore(storeDir)
assert.equal(nameToKey(keyToName('page_a:b@c_1')), 'page_a:b@c_1')
assert.doesNotMatch(keyToName('page_a:b@c_1'), /[:\\/]/)
ok('keys with characters Windows forbids become safe file names and back')

for (let d = 0; d < 5; d++) for (let p = 1; p <= 40; p++) await store.put(`page_doc${d}_${p}`, { d, p })
await store.put('course_x', { name: 'OS' })
const one = await store.list('page', 'page_doc3_')
assert.equal(one.length, 40)
assert.ok(one.every(([k]) => k.startsWith('page_doc3_')))
assert.deepEqual(one[0], ['page_doc3_1', { d: 3, p: 1 }])
assert.equal((await store.list('page')).length, 200)
assert.equal((await store.list('course')).length, 1)
assert.equal((await store.list('page', 'course_')).length, 200) // a prefix of another kind is ignored
ok('list by kind, and by prefix reads only that document’s pages')

fs.writeFileSync(path.join(storeDir, keyToName('page_doc0_999')), '{ half written')
assert.equal((await store.list('page', 'page_doc0_')).length, 40)
assert.equal(await store.get('page_doc0_999'), null)
ok('a damaged file is skipped instead of breaking the whole list')

await store.delete('course_x')
assert.equal(await store.get('course_x'), null)
await store.delete('course_x') // deleting twice is fine
ok('get / delete')

// --- IPC sender check (with a stand-in for electron) ---
const realLoad = Module._load
Module._load = function (request, ...rest) {
  if (request === 'electron') return { ipcMain: { handle() {}, on() {} } }
  return realLoad.call(this, request, ...rest)
}
const { trustedSender } = require('../electron/ipc.cjs')
Module._load = realLoad
const ev = (url, parent = null) => ({ senderFrame: { url, parent } })
assert.equal(trustedSender(ev('app://studydesk/index.html')), true)
assert.equal(trustedSender(ev('app://studydesk/index.html#course=1')), true)
assert.equal(trustedSender(ev('app://visual/abc')), false)
assert.equal(trustedSender(ev('app://studydesk/index.html', {})), false) // an iframe, even same origin
assert.equal(trustedSender(ev('https://evil.example/')), false)
assert.equal(trustedSender({ senderFrame: null }), false)
ok('IPC answers only the top-level app://studydesk page')

// --- Backup and restore ---
{
  const backup = require('../electron/backup.cjs')
  const yazl = require('yazl')
  const b64 = (k) => Buffer.from(k).toString('base64url') + '.json'
  const mk = (name) => {
    const root = path.join(dir, name)
    fs.mkdirSync(path.join(root, 'store'), { recursive: true })
    fs.mkdirSync(path.join(root, 'files'), { recursive: true })
    return { root, storeDir: path.join(root, 'store'), filesDir: path.join(root, 'files'), safetyDir: path.join(root, 'backups') }
  }
  const put = (d, key, doc) => fs.writeFileSync(path.join(d.storeDir, b64(key)), JSON.stringify(doc))
  const get = (d, key) => JSON.parse(fs.readFileSync(path.join(d.storeDir, b64(key)), 'utf8'))
  const has = (d, key) => fs.existsSync(path.join(d.storeDir, b64(key)))
  const zipOf = async (out, entries) => {
    const z = new yazl.ZipFile()
    for (const [name, data] of entries) z.addBuffer(Buffer.from(data), name)
    z.end()
    await new Promise((res, rej) => z.outputStream.pipe(fs.createWriteStream(out)).on('close', res).on('error', rej))
  }
  const manifest = JSON.stringify({ app: 'StudyDesk', format: 1 })
  const id = 'a'.repeat(32)

  // Round trip into an empty folder.
  const a = mk('bk-a')
  put(a, 'course_1', { name: 'Operating Systems' })
  put(a, 'doc_1', { courseId: '1', fileId: id, title: 'Lecture 9' })
  const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), (await import('node:crypto')).randomBytes(5 * 1024 * 1024)])
  fs.writeFileSync(path.join(a.filesDir, id), pdf)
  fs.writeFileSync(path.join(a.filesDir, `${id}.type`), 'application/pdf')
  fs.writeFileSync(path.join(a.storeDir, 'not-a-record.txt'), 'x') // ignored
  const file = path.join(dir, 'my.studydesk')
  const ex = await backup.exportBackup({ ...a, out: file, appVersion: '1.0.8' })
  assert.deepEqual([ex.courses, ex.records, ex.files], [1, 2, 1])
  assert.ok(fs.readdirSync(dir).every((n) => !n.endsWith('.tmp')))
  assert.deepEqual(await backup.inspectBackup(file), { courses: 1, records: 2, files: 1, createdAt: (await backup.inspectBackup(file)).createdAt })
  const b = mk('bk-b')
  const im = await backup.importBackup({ file, ...b })
  assert.equal(im.replaced, 0)
  assert.equal(im.safety, null)
  assert.deepEqual(get(b, 'course_1'), { name: 'Operating Systems' })
  assert.ok(fs.readFileSync(path.join(b.filesDir, id)).equals(pdf))
  assert.equal(fs.readFileSync(path.join(b.filesDir, `${id}.type`), 'utf8'), 'application/pdf')
  assert.deepEqual(fs.readdirSync(b.root).sort(), ['files', 'store']) // work folder cleaned up
  ok('backup: save and restore round trip (records, a 5 MB PDF and its type)')

  // Restore over existing data: replaced records are saved first, local-only ones are kept.
  put(b, 'course_1', { name: 'OS (edited here)' })
  put(b, 'course_2', { name: 'Only on this PC' })
  const im2 = await backup.importBackup({ file, ...b })
  assert.equal(im2.replaced, 2)
  assert.deepEqual(get(b, 'course_1'), { name: 'Operating Systems' })
  assert.deepEqual(get(b, 'course_2'), { name: 'Only on this PC' })
  assert.ok(im2.safety && fs.existsSync(im2.safety))
  const c = mk('bk-c')
  await backup.importBackup({ file: im2.safety, ...c }) // the safety copy restores the edited version
  assert.deepEqual(get(c, 'course_1'), { name: 'OS (edited here)' })
  ok('backup: restoring keeps local-only courses and saves replaced ones to a before-restore backup')

  // Bad files: nothing is written unless the whole backup checks out.
  const d = mk('bk-d')
  const reject = async (name, entries, re) => {
    const f = path.join(dir, name)
    if (Array.isArray(entries)) await zipOf(f, entries)
    else fs.writeFileSync(f, entries)
    await assert.rejects(backup.importBackup({ file: f, ...d }), re)
    assert.deepEqual(fs.readdirSync(d.storeDir), [])
    assert.deepEqual(fs.readdirSync(d.filesDir), [])
    assert.deepEqual(fs.readdirSync(d.root).sort(), ['files', 'store'])
  }
  await reject('not-zip.studydesk', 'hello', /not a StudyDesk backup/)
  await reject('no-manifest.studydesk', [[`store/${b64('course_9')}`, '{}']], /not a StudyDesk backup/)
  await reject('other-app.studydesk', [['manifest.json', '{"app":"Other","format":1}']], /not a StudyDesk backup/)
  await reject('newer.studydesk', [['manifest.json', '{"app":"StudyDesk","format":99}']], /newer StudyDesk/)
  await reject('bad-json.studydesk', [['manifest.json', manifest], [`store/${b64('course_8')}`, '{"ok":1}'], [`store/${b64('course_9')}`, '{oops']], /damaged/)

  // A path that tries to leave the folder (zip-slip) is refused by the zip reader.
  const slip = path.join(dir, 'slip.studydesk')
  await zipOf(slip, [['manifest.json', manifest], [`files/${id}`, 'x']])
  const evil = '../'.repeat(10) + 'evil.txt'.padEnd(38 - 30, 'x')
  assert.equal(evil.length, 38)
  const raw = fs.readFileSync(slip)
  const name = Buffer.from(`files/${id}`)
  for (let i = raw.indexOf(name); i >= 0; i = raw.indexOf(name, i + 1)) Buffer.from(evil).copy(raw, i)
  fs.writeFileSync(slip, raw)
  await reject('slip.studydesk', raw, /damaged|not a StudyDesk/)
  assert.ok(!fs.existsSync(path.join(dir, 'evil.txt')) && !fs.existsSync(path.join(d.root, 'evil.txt')))

  // Unknown names are ignored and an unsafe content type falls back to PDF.
  const odd = path.join(dir, 'odd.studydesk')
  await zipOf(odd, [
    ['manifest.json', manifest],
    ['evil.txt', 'x'],
    ['store/x.txt', 'x'],
    [`store/${b64('course_7')}`, '{"name":"ok"}'],
    [`files/${id}`, '%PDF'],
    [`files/${id}.type`, 'text/html'],
  ])
  await backup.importBackup({ file: odd, ...d })
  assert.deepEqual(fs.readdirSync(d.storeDir), [b64('course_7')])
  assert.equal(fs.readFileSync(path.join(d.filesDir, `${id}.type`), 'utf8'), 'application/pdf')
  assert.ok(!fs.existsSync(path.join(d.root, 'evil.txt')))
  ok('backup: refuses non-backups, newer formats, damaged records and zip-slip paths; ignores unknown entries')
}

fs.rmSync(dir, { recursive: true, force: true })
console.log('\nAll main-process checks passed.')
