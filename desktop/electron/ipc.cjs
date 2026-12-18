// Every IPC handler goes through here: requests are only answered when they come from
// StudyDesk's own page (app://studydesk, or the Vite dev server in `npm run app:dev`).
// A visual, an injected frame or any other page gets an error instead.
'use strict'

const { ipcMain } = require('electron')

const DEV_URL = process.env.STUDYDESK_DEV_URL

function trustedSender(event) {
  const frame = event.senderFrame
  if (!frame || frame.parent) return false // the top-level app page only, never an iframe
  const url = frame.url || ''
  return url.startsWith('app://studydesk/') || (!!DEV_URL && url.startsWith(DEV_URL))
}

function handle(channel, fn) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!trustedSender(event)) throw new Error(`Blocked ${channel} from an untrusted page`)
    return fn(event, ...args)
  })
}

function on(channel, fn) {
  ipcMain.on(channel, (event, ...args) => {
    if (trustedSender(event)) fn(event, ...args)
  })
}

module.exports = { handle, on, trustedSender }
