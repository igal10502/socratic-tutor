// StudyDesk desktop: the Electron main process.
// - Serves the built app from dist/ on a private app:// scheme (workers and fetch work there).
// - Keeps your courses, notes and PDFs in your user folder (no cloud, no account).
// - Bridges the tutor to the Claude Code and Antigravity CLIs (see ai.cjs). No API keys.
'use strict'

const { app, BrowserWindow, protocol, shell, net, Menu, session, dialog } = require('electron')
const fs = require('node:fs')
const fsp = require('node:fs/promises')
const path = require('node:path')
const crypto = require('node:crypto')
const { pathToFileURL } = require('node:url')
const ai = require('./ai.cjs')
const ipc = require('./ipc.cjs')
const { AnswerCache } = require('./cache.cjs')
const { writeAtomic, createStore } = require('./store.cjs')
const { setupUpdater } = require('./updater.cjs')
const backup = require('./backup.cjs')

const DEV_URL = process.env.STUDYDESK_DEV_URL // set by `npm run app:dev`
const DIST = path.join(__dirname, '..', 'dist')

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } },
])

// ---------- local data ----------

let DATA, STORE_DIR, FILES_DIR, SETTINGS_FILE, answerCache

function initPaths() {
  DATA = app.getPath('userData')
  STORE_DIR = path.join(DATA, 'store')
  FILES_DIR = path.join(DATA, 'files')
  SETTINGS_FILE = path.join(DATA, 'ai-settings.json')
  fs.mkdirSync(STORE_DIR, { recursive: true })
  fs.mkdirSync(FILES_DIR, { recursive: true })
  store = createStore(STORE_DIR)
  answerCache = new AnswerCache(path.join(DATA, 'ai-cache'))
  setTimeout(() => answerCache.prune(), 5000) // after the window is up
}

function readSettings() {
  try {
    return ai.normalizeSettings(JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')))
  } catch {
    return ai.defaultSettings()
  }
}

const saveSettings = (s) => writeAtomic(SETTINGS_FILE, JSON.stringify(s, null, 2))

const FILE_ID = /^[a-f0-9]{32}$/
const SAFE_FILE_TYPES = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'text/plain'])

let store

function registerIpc() {
  ipc.handle('store:get', (_e, key) => store.get(key))
  ipc.handle('store:put', (_e, key, doc) => store.put(key, doc))
  ipc.handle('store:delete', (_e, key) => store.delete(key))
  ipc.handle('store:list', (_e, kind, prefix) => store.list(kind, prefix))

  ipc.handle('files:upload', async (_e, bytes, contentType) => {
    const id = crypto.randomUUID().replace(/-/g, '')
    await fsp.writeFile(path.join(FILES_DIR, id), Buffer.from(bytes))
    await fsp.writeFile(path.join(FILES_DIR, `${id}.type`), contentType || 'application/pdf')
    return { id, url: `app://files/${id}`, sizeBytes: bytes.byteLength, contentType: contentType || 'application/pdf' }
  })
  ipc.handle('files:load', async (_e, id) => {
    if (!FILE_ID.test(id)) throw new Error('bad file id')
    const b = await fsp.readFile(path.join(FILES_DIR, id))
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)
  })
  ipc.handle('files:delete', async (_e, id) => {
    if (!FILE_ID.test(id)) return
    await fsp.rm(path.join(FILES_DIR, id), { force: true })
    await fsp.rm(path.join(FILES_DIR, `${id}.type`), { force: true })
  })

  // ---- AI jobs: one AbortController per job id, streamed back on 'ai:event' ----
  const jobs = new Map()
  const send = (wc, id, ev) => !wc.isDestroyed() && wc.send('ai:event', id, ev)

  ipc.handle('ai:ask', async (e, id, input, opts) => {
    const ctl = new AbortController()
    jobs.set(id, ctl)
    try {
      return await ai.ask(input, {
        task: opts?.task,
        tier: opts?.tier,
        json: opts?.json,
        images: opts?.images,
        effort: opts?.effort,
        cache: opts?.cache,
        cacheStore: answerCache,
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
  ipc.handle('ai:visual', async (e, id, req) => {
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
  ipc.handle('visual:host', (_e, html) => hostVisual(html))
  ipc.on('ai:cancel', (_e, id) => jobs.get(id)?.abort())

  // Checking 4 AIs starts 4 programs; reuse the answer for 30 s unless asked to check again.
  let statusMemo = null
  ipc.handle('ai:status', async (_e, force) => {
    const settings = readSettings()
    const key = JSON.stringify(settings)
    if (!force && statusMemo && statusMemo.key === key && Date.now() - statusMemo.at < 30_000) return statusMemo.value
    const value = { ...ai.catalog(), status: await ai.status(settings), settings, cache: answerCache.stats() }
    statusMemo = { key, at: Date.now(), value }
    return value
  })
  ipc.handle('ai:clearCache', () => {
    answerCache.clear()
    statusMemo = null
    return answerCache.stats()
  })
  // patch: { providers?: {id: partial cfg}, routes?: {task: providerId} }
  ipc.handle('ai:settings', async (_e, patch) => {
    const s = readSettings()
    try {
      for (const [id, cfg] of Object.entries(patch?.providers ?? {})) {
        s.providers[id] = { ...s.providers[id], ...ai.validateProviderPatch(id, cfg) } // throws on anything unsafe
      }
    } catch (err) {
      return { error: { code: err?.code ?? 'invalid_setting', message: String(err?.message ?? err) } }
    }
    for (const [task, id] of Object.entries(patch?.routes ?? {})) {
      if (ai.TASKS.some((t) => t.id === task) && ai.PROVIDERS[id]) s.routes[task] = id
    }
    const next = ai.normalizeSettings(s)
    await saveSettings(next)
    statusMemo = null
    return next
  })
  // Easy connect: opens a PowerShell window that installs or signs in to one AI.
  ipc.handle('ai:setup', (_e, id, step) => {
    if (!ai.PROVIDERS[id] || (step !== 'install' && step !== 'login')) throw new Error('bad setup request')
    return ai.openSetupWindow(id, step, readSettings())
  })
  // One tiny real request; remembers that this AI works.
  ipc.handle('ai:test', async (e, jobId, id) => {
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
  ipc.handle('app:openData', () => shell.openPath(DATA))

  // ---- Backup: the file is chosen in a native dialog here, never passed in from the page ----
  let backupBusy = false
  const once = async (fn) => {
    if (backupBusy) return { error: 'A backup or restore is already running.' }
    backupBusy = true
    try {
      return await fn()
    } catch (e) {
      return { error: e instanceof backup.BackupError ? e.message : `Something went wrong: ${e?.message ?? e}` }
    } finally {
      backupBusy = false
    }
  }
  ipc.handle('backup:export', (e) =>
    once(async () => {
      const win = BrowserWindow.fromWebContents(e.sender)
      const day = new Date().toISOString().slice(0, 10)
      const pick = await dialog.showSaveDialog(win, {
        title: 'Save a backup of your courses',
        defaultPath: path.join(app.getPath('documents'), `StudyDesk backup ${day}.studydesk`),
        filters: [{ name: 'StudyDesk backup', extensions: ['studydesk'] }],
      })
      if (pick.canceled || !pick.filePath) return { canceled: true }
      const out = pick.filePath.endsWith('.studydesk') ? pick.filePath : `${pick.filePath}.studydesk`
      const r = await backup.exportBackup({ storeDir: STORE_DIR, filesDir: FILES_DIR, out, appVersion: app.getVersion() })
      return { ...r, path: out }
    }),
  )
  ipc.handle('backup:import', (e) =>
    once(async () => {
      const win = BrowserWindow.fromWebContents(e.sender)
      const pick = await dialog.showOpenDialog(win, {
        title: 'Restore courses from a backup',
        defaultPath: app.getPath('documents'),
        filters: [{ name: 'StudyDesk backup', extensions: ['studydesk'] }],
        properties: ['openFile'],
      })
      if (pick.canceled || !pick.filePaths[0]) return { canceled: true }
      const file = pick.filePaths[0]
      const info = await backup.inspectBackup(file)
      const made = info.createdAt ? ` made on ${new Date(info.createdAt).toLocaleString()}` : ''
      const ok = await dialog.showMessageBox(win, {
        type: 'question',
        buttons: ['Restore', 'Cancel'],
        defaultId: 0,
        cancelId: 1,
        title: 'Restore from backup',
        message: `Restore ${info.courses} course${info.courses === 1 ? '' : 's'} and ${info.files} file${info.files === 1 ? '' : 's'} from this backup${made}?`,
        detail:
          'Courses and notes that are only on this PC are kept. If something is both here and in the backup, the backup’s copy is used, ' +
          'and the version on this PC is saved first in the Backups folder (Open data folder → backups).',
      })
      if (ok.response !== 0) return { canceled: true }
      return await backup.importBackup({ file, storeDir: STORE_DIR, filesDir: FILES_DIR, safetyDir: path.join(DATA, 'backups'), appVersion: app.getVersion() })
    }),
  )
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
      const stored = await fsp.readFile(path.join(FILES_DIR, `${id}.type`), 'utf8').catch(() => 'application/pdf')
      // Only document types are served, never HTML or script, and the browser mustn't guess.
      const type = SAFE_FILE_TYPES.has(stored.trim()) ? stored.trim() : 'application/octet-stream'
      const body = await fsp.readFile(path.join(FILES_DIR, id)).catch(() => null)
      return body
        ? new Response(body, { headers: { 'content-type': type, 'x-content-type-options': 'nosniff' } })
        : new Response('not found', { status: 404 })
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
    if (/^https:\/\//.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    const ok = url.startsWith('app://studydesk/') || (DEV_URL && url.startsWith(DEV_URL))
    if (!ok) {
      e.preventDefault()
      if (/^https:\/\//.test(url)) shell.openExternal(url)
    }
  })
  // If the page crashes or is killed (e.g. out of memory), load it again instead of
  // leaving a blank window. Data is saved as you go, so nothing is lost.
  let crashes = 0
  win.webContents.on('render-process-gone', (_e, details) => {
    if (details.reason === 'clean-exit' || win.isDestroyed()) return
    crashes++
    if (crashes <= 3) setTimeout(() => !win.isDestroyed() && win.reload(), 500)
  })
  win.loadURL(DEV_URL || 'app://studydesk/index.html')
}

// ---------- hardening ----------

/** StudyDesk needs no camera, microphone, location, notifications etc. Only copying to the clipboard. */
const ALLOWED_PERMISSIONS = new Set(['clipboard-sanitized-write'])

function lockDownSession() {
  const ses = session.defaultSession
  ses.setPermissionRequestHandler((_wc, permission, callback) => callback(ALLOWED_PERMISSIONS.has(permission)))
  ses.setPermissionCheckHandler((_wc, permission) => ALLOWED_PERMISSIONS.has(permission))
  ses.setDevicePermissionHandler(() => false)
  // No spell-check: Electron would otherwise download dictionaries from Google at start.
  ses.setSpellCheckerEnabled(false)
  ses.setSpellCheckerLanguages([])
  // Nothing in the app downloads files through the window.
  ses.on('will-download', (e) => e.preventDefault())
}

app.on('web-contents-created', (_e, contents) => {
  // No <webview> tags, no new windows, no navigation away from the app, anywhere.
  contents.on('will-attach-webview', (e) => e.preventDefault())
  // Frames (the animated visuals) may only show app://visual/ pages: a visual can't
  // navigate itself to a website and leak what it was given.
  contents.on('will-frame-navigate', (e) => {
    if (e.isMainFrame) return
    if (!e.url.startsWith('app://visual/') && e.url !== 'about:blank') e.preventDefault()
  })
  contents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
})

// One copy of the app at a time (two would fight over the same data files).
// A second copy hands over to the first and exits before doing anything else.
const firstInstance = app.requestSingleInstanceLock()
if (!firstInstance) app.exit(0)
app.on('second-instance', () => {
  const w = BrowserWindow.getAllWindows()[0]
  if (w) {
    if (w.isMinimized()) w.restore()
    w.focus()
  }
})

app.whenReady().then(() => {
  if (!firstInstance) return
  initPaths()
  lockDownSession()
  ai.cleanTemp()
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
