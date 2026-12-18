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

fs.rmSync(dir, { recursive: true, force: true })
console.log('\nAll main-process checks passed.')
