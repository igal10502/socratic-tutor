// StudyDesk desktop: the Electron main process.
// - Serves the built app from dist/ on a private app:// scheme (workers and fetch work there).
// - Keeps your courses, notes and PDFs in your user folder (no cloud, no account).
// - Bridges the tutor to the Claude Code and Antigravity CLIs (see ai.cjs). No API keys.
'use strict'

const { app, BrowserWindow, ipcMain, protocol, shell, net, Menu } = require('electron')
const fs = require('node:fs')
const fsp = require('node:fs/promises')
const path = require('node:path')
const crypto = require('node:crypto')
const { pathToFileURL } = require('node:url')
const ai = require('./ai.cjs')
const { setupUpdater } = require('./updater.cjs')

const DEV_URL = process.env.STUDYDESK_DEV_URL // set by `npm run app:dev`
const DIST = path.join(__dirname, '..', 'dist')

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } },
])

// ---------- local data ----------

let DATA, STORE_DIR, FILES_DIR, SETTINGS_FILE

function initPaths() {
  DATA = app.getPath('userData')
  STORE_DIR = path.join(DATA, 'store')
  FILES_DIR = path.join(DATA, 'files')
  SETTINGS_FILE = path.join(DATA, 'ai-settings.json')
  fs.mkdirSync(STORE_DIR, { recursive: true })
  fs.mkdirSync(FILES_DIR, { recursive: true })
}

function readSettings() {
  try {
    return ai.normalizeSettings(JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')))
  } catch {
    return ai.defaultSettings()
  }
}

const saveSettings = (s) => writeAtomic(SETTINGS_FILE, JSON.stringify(s, null, 2))

// Store keys contain characters Windows filenames can't hold (':'), so name files by base64url.
const keyFile = (key) => path.join(STORE_DIR, Buffer.from(key, 'utf8').toString('base64url') + '.json')
const fileKey = (name) => Buffer.from(name.slice(0, -5), 'base64url').toString('utf8')
const FILE_ID = /^[a-f0-9]{32}$/

async function writeAtomic(file, data) {
  const tmp = `${file}.${process.pid}.tmp`
  await fsp.writeFile(tmp, data)
  await fsp.rename(tmp, file)
}

function registerIpc() {
  ipcMain.handle('store:get', async (_e, key) => {
    try {
      return JSON.parse(await fsp.readFile(keyFile(key), 'utf8'))
    } catch {
      return null
    }
  })
  ipcMain.handle('store:put', (_e, key, doc) => writeAtomic(keyFile(key), JSON.stringify(doc)))
  ipcMain.handle('store:delete', (_e, key) => fsp.rm(keyFile(key), { force: true }))
  ipcMain.handle('store:list', async (_e, kind) => {
    const rows = []
    for (const name of await fsp.readdir(STORE_DIR)) {
      if (!name.endsWith('.json')) continue
      const key = fileKey(name)
      if (!key.startsWith(`${kind}_`)) continue
      try {
        rows.push([key, JSON.parse(await fsp.readFile(path.join(STORE_DIR, name), 'utf8'))])
      } catch {
        // skip a half-written file
      }
    }
    return rows.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  })

  ipcMain.handle('files:upload', async (_e, bytes, contentType) => {
    const id = crypto.randomUUID().replace(/-/g, '')
    await fsp.writeFile(path.join(FILES_DIR, id), Buffer.from(bytes))
    await fsp.writeFile(path.join(FILES_DIR, `${id}.type`), contentType || 'application/pdf')
    return { id, url: `app://files/${id}`, sizeBytes: bytes.byteLength, contentType: contentType || 'application/pdf' }
  })
  ipcMain.handle('files:load', async (_e, id) => {
    if (!FILE_ID.test(id)) throw new Error('bad file id')
    const b = await fsp.readFile(path.join(FILES_DIR, id))
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)
  })
  ipcMain.handle('files:delete', async (_e, id) => {
    if (!FILE_ID.test(id)) return
    await fsp.rm(path.join(FILES_DIR, id), { force: true })
    await fsp.rm(path.join(FILES_DIR, `${id}.type`), { force: true })
  })

  // ---- AI jobs: one AbortController per job id, streamed back on 'ai:event' ----
  const jobs = new Map()
  const send = (wc, id, ev) => !wc.isDestroyed() && wc.send('ai:event', id, ev)

  ipcMain.handle('ai:ask', async (e, id, input, opts) => {
    const ctl = new AbortController()
    jobs.set(id, ctl)
    try {
      return await ai.ask(input, {
        task: opts?.task,
        tier: opts?.tier,
        json: opts?.json,
        images: opts?.images,
        settings: readSettings(),
        signal: ctl.signal,
        onText: (text) => send(e.sender, id, { type: 'text', text }),
      })
    } catch (err) {
      return { error: err && typeof err === 'object' && err.code ? err : { code: 'upstream_error', message: String(err?.message ?? err) } }
    } finally {
      jobs.delete(id)
    }
  })
  ipcMain.handle('ai:visual', async (e, id, req) => {
    const ctl = new AbortController()
    jobs.set(id, ctl)
    try {
      return await ai.makeVisual(req, {
        settings: readSettings(),
        signal: ctl.signal,
        onProgress: (p) => send(e.sender, id, { type: 'progress', ...p }),
      })
    } catch (err) {
      return { error: err && typeof err === 'object' && err.code ? err : { code: 'upstream_error', message: String(err?.message ?? err) } }
    } finally {
      jobs.delete(id)
    }
  })
  ipcMain.handle('visual:host', (_e, html) => hostVisual(html))
  ipcMain.on('ai:cancel', (_e, id) => jobs.get(id)?.abort())

  ipcMain.handle('ai:status', async () => {
    const settings = readSettings()
    return { ...ai.catalog(), status: await ai.status(settings), settings }
  })
  // patch: { providers?: {id: partial cfg}, routes?: {task: providerId} }
  ipcMain.handle('ai:settings', async (_e, patch) => {
    const s = readSettings()
    for (const [id, cfg] of Object.entries(patch?.providers ?? {})) {
      if (ai.PROVIDERS[id] && cfg && typeof cfg === 'object') s.providers[id] = { ...s.providers[id], ...cfg }
    }
    for (const [task, id] of Object.entries(patch?.routes ?? {})) {
      if (ai.TASKS.some((t) => t.id === task) && ai.PROVIDERS[id]) s.routes[task] = id
    }
    const next = ai.normalizeSettings(s)
    await saveSettings(next)
    return next
  })
  // Easy connect: opens a PowerShell window that installs or signs in to one AI.
  ipcMain.handle('ai:setup', (_e, id, step) => {
    if (!ai.PROVIDERS[id] || (step !== 'install' && step !== 'login')) throw new Error('bad setup request')
    return ai.openSetupWindow(id, step, readSettings())
  })
  // One tiny real request; remembers that this AI works.
  ipcMain.handle('ai:test', async (e, jobId, id) => {
    const ctl = new AbortController()
    jobs.set(jobId, ctl)
    const s = readSettings()
    try {
      const r = await ai.ask('Reply with exactly: StudyDesk connected. Then one short friendly sentence to a student.', {
        settings: s,
        provider: id,
        tier: 'quick',
        signal: ctl.signal,
        onText: (text) => send(e.sender, jobId, { type: 'text', text }),
      })
      s.verified[id] = Date.now()
      await saveSettings(s)
      return { text: r.text }
    } catch (err) {
      if (s.verified[id]) {
        delete s.verified[id]
        await saveSettings(s)
      }
      return { error: err && typeof err === 'object' && err.code ? err : { code: 'upstream_error', message: String(err?.message ?? err) } }
    } finally {
      jobs.delete(jobId)
    }
  })
  ipcMain.handle('app:openData', () => shell.openPath(DATA))
}

// ---------- Gemini visuals: each one served from app://visual/<id> with its own strict CSP ----------
// Its own origin + sandboxed iframe = the visual's scripts can animate, but can't reach the
// network, your files or the app.
const VISUAL_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; base-uri 'none'; form-action 'none'"
const visuals = new Map() // id -> html (kept while the app runs; the renderer also saves it in the store)
const VISUAL_ID = /^[a-f0-9]{32}$/

function hostVisual(html) {
  const id = crypto.randomUUID().replace(/-/g, '')
  visuals.set(id, String(html))
  if (visuals.size > 50) visuals.delete(visuals.keys().next().value)
  return `app://visual/${id}`
}

// ---------- window ----------

function serveApp() {
  protocol.handle('app', async (req) => {
    const url = new URL(req.url)
    if (url.host === 'visual') {
      const id = url.pathname.slice(1)
      const html = VISUAL_ID.test(id) ? visuals.get(id) : undefined
      if (html == null) return new Response('gone', { status: 404 })
      return new Response(html, {
        headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': VISUAL_CSP, 'x-content-type-options': 'nosniff' },
      })
    }
    if (url.host === 'files') {
      const id = url.pathname.slice(1)
      if (!FILE_ID.test(id)) return new Response('not found', { status: 404 })
      const type = await fsp.readFile(path.join(FILES_DIR, `${id}.type`), 'utf8').catch(() => 'application/pdf')
      const body = await fsp.readFile(path.join(FILES_DIR, id)).catch(() => null)
      return body ? new Response(body, { headers: { 'content-type': type } }) : new Response('not found', { status: 404 })
    }
    // app://studydesk/<path> -> dist/<path>, never outside dist.
    const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html'
    const file = path.normalize(path.join(DIST, rel))
    if (!file.startsWith(DIST + path.sep)) return new Response('forbidden', { status: 403 })
    return net.fetch(pathToFileURL(file).toString())
  })
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#060913',
    title: 'StudyDesk',
    icon: path.join(__dirname, 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  })
  // Links open in your normal browser; the app window never navigates away.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    const ok = url.startsWith('app://studydesk/') || (DEV_URL && url.startsWith(DEV_URL))
    if (!ok) {
      e.preventDefault()
      if (/^https?:/.test(url)) shell.openExternal(url)
    }
  })
  win.loadURL(DEV_URL || 'app://studydesk/index.html')
}

app.whenReady().then(() => {
  initPaths()
  serveApp()
  registerIpc()
  setupUpdater()
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: 'fileMenu' },
      { role: 'editMenu' },
      { role: 'viewMenu' },
      { role: 'windowMenu' },
    ]),
  )
  createWindow()
  app.on('activate', () => BrowserWindow.getAllWindows().length === 0 && createWindow())
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
