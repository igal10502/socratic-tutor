// The only bridge between the page and your computer. The page gets this small,
// fixed API (window.studydesk); it never gets Node, the file system or a shell.
'use strict'
const { contextBridge, ipcRenderer } = require('electron')

const listeners = new Map()
ipcRenderer.on('ai:event', (_e, id, ev) => listeners.get(id)?.(ev))

async function job(channel, id, payload, onEvent) {
  if (onEvent) listeners.set(id, onEvent)
  try {
    const r = await ipcRenderer.invoke(channel, id, ...payload)
    if (r && r.error) throw r.error
    return r
  } finally {
    listeners.delete(id)
  }
}

contextBridge.exposeInMainWorld('studydesk', {
  version: 1,
  store: {
    get: (key) => ipcRenderer.invoke('store:get', key),
    put: (key, doc) => ipcRenderer.invoke('store:put', key, doc),
    delete: (key) => ipcRenderer.invoke('store:delete', key),
    list: (kind, prefix) => ipcRenderer.invoke('store:list', kind, prefix),
  },
  backup: {
    export: () => ipcRenderer.invoke('backup:export'),
    import: () => ipcRenderer.invoke('backup:import'),
  },
  files: {
    upload: (bytes, contentType) => ipcRenderer.invoke('files:upload', bytes, contentType),
    load: (id) => ipcRenderer.invoke('files:load', id),
    delete: (id) => ipcRenderer.invoke('files:delete', id),
  },
  ai: {
    ask: (id, input, opts, onEvent) => job('ai:ask', id, [input, opts], onEvent),
    visual: (id, req, onEvent) => job('ai:visual', id, [req], onEvent),
    /** Returns an app://visual/ URL to show the HTML in a sandboxed iframe. */
    host: (html) => ipcRenderer.invoke('visual:host', html),
    cancel: (id) => ipcRenderer.send('ai:cancel', id),
    status: (force) => ipcRenderer.invoke('ai:status', !!force),
    clearCache: () => ipcRenderer.invoke('ai:clearCache'),
    saveSettings: async (patch) => {
      const r = await ipcRenderer.invoke('ai:settings', patch)
      if (r && r.error) throw r.error
      return r
    },
    setup: (providerId, step) => ipcRenderer.invoke('ai:setup', providerId, step),
    test: (id, providerId, onEvent) => job('ai:test', id, [providerId], onEvent),
  },
  openDataFolder: () => ipcRenderer.invoke('app:openData'),
  updates: {
    state: () => ipcRenderer.invoke('update:state'),
    check: () => ipcRenderer.invoke('update:check'),
    download: () => ipcRenderer.invoke('update:download'),
    install: () => ipcRenderer.invoke('update:install'),
    /** Calls fn with the new state on every change; returns an unsubscribe function. */
    onChange: (fn) => {
      const h = (_e, st) => fn(st)
      ipcRenderer.on('update:event', h)
      return () => ipcRenderer.removeListener('update:event', h)
    },
  },
})
