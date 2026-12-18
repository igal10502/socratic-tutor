// App updates: check GitHub Releases, download in the background, install on restart.
// The release feed is set in package.json > build.publish (electron-builder writes it into
// the installed app as app-update.yml). Updates work in the installed app, not in `npm run app`
// and not in the portable .exe.
'use strict'

const { app, BrowserWindow } = require('electron')
const ipc = require('./ipc.cjs')

let autoUpdater = null
let state = { phase: 'idle', version: null, percent: 0, error: null, notes: null, checkedAt: null }

function broadcast() {
  for (const w of BrowserWindow.getAllWindows()) if (!w.webContents.isDestroyed()) w.webContents.send('update:event', state)
}
function set(patch) {
  state = { ...state, ...patch }
  broadcast()
}

function plainNotes(n) {
  if (!n) return null
  const text = Array.isArray(n) ? n.map((x) => x.note ?? '').join('\n') : String(n)
  return text.replace(/<[^>]+>/g, '').trim().slice(0, 2000) || null
}

function friendly(err) {
  const m = String(err?.message ?? err)
  if (/404|Cannot find latest|No published versions|HttpError: 404/i.test(m)) {
    return 'No published release found. Merging code doesn’t create one: a release is made by the “Desktop release” workflow (push a desktop-v… tag). If the repository is private, the app can’t see its releases.'
  }
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|net::ERR/i.test(m)) return 'Couldn’t reach GitHub. Check your internet connection and try again.'
  if (/app-update\.yml/i.test(m)) return 'This copy can’t update itself. Install StudyDesk with the Setup .exe to get updates.'
  return m.split('\n')[0].slice(0, 300)
}

function setupUpdater() {
  const canUpdate = app.isPackaged && !process.env.PORTABLE_EXECUTABLE_DIR
  if (canUpdate) {
    try {
      ;({ autoUpdater } = require('electron-updater'))
    } catch {
      autoUpdater = null
    }
  }

  if (autoUpdater) {
    autoUpdater.autoDownload = false // the user chooses when to download
    autoUpdater.autoInstallOnAppQuit = true // a downloaded update installs next time you close the app
    autoUpdater.on('checking-for-update', () => set({ phase: 'checking', error: null }))
    autoUpdater.on('update-available', (i) => set({ phase: 'available', version: i.version, notes: plainNotes(i.releaseNotes), checkedAt: Date.now() }))
    autoUpdater.on('update-not-available', () => set({ phase: 'latest', version: null, checkedAt: Date.now() }))
    autoUpdater.on('download-progress', (p) => set({ phase: 'downloading', percent: Math.round(p.percent ?? 0) }))
    autoUpdater.on('update-downloaded', (i) => set({ phase: 'ready', version: i.version, percent: 100 }))
    autoUpdater.on('error', (e) => set({ phase: 'error', error: friendly(e) }))
  }

  ipc.handle('update:state', () => ({
    ...state,
    current: app.getVersion(),
    supported: !!autoUpdater,
    reason: autoUpdater
      ? null
      : !app.isPackaged
        ? 'Updates work in the installed app (not when started with npm run app).'
        : 'The portable .exe can’t update itself. Install StudyDesk with the Setup .exe to get updates.',
  }))
  ipc.handle('update:check', async () => {
    if (!autoUpdater) return state
    try {
      await autoUpdater.checkForUpdates()
    } catch (e) {
      set({ phase: 'error', error: friendly(e) })
    }
    return state
  })
  ipc.handle('update:download', async () => {
    if (!autoUpdater || state.phase !== 'available') return state
    set({ phase: 'downloading', percent: 0 })
    try {
      await autoUpdater.downloadUpdate()
    } catch (e) {
      set({ phase: 'error', error: friendly(e) })
    }
    return state
  })
  ipc.handle('update:install', () => {
    if (!autoUpdater || state.phase !== 'ready') return false
    // Closes StudyDesk, runs the installer quietly, and opens the new version.
    setImmediate(() => autoUpdater.quitAndInstall(true, true))
    return true
  })

  // A quiet check shortly after start; the AI & tasks button shows a dot if there's an update.
  if (autoUpdater) setTimeout(() => autoUpdater.checkForUpdates().catch((e) => set({ phase: 'error', error: friendly(e) })), 8000)
}

module.exports = { setupUpdater }
