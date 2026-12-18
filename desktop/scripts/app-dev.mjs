// Hot-reload development: Vite dev server + Electron window pointed at it.
import { spawn } from 'node:child_process'
import { createServer } from 'vite'

const server = await createServer({ server: { port: 5174 } })
await server.listen()
const url = `http://localhost:${server.config.server.port}/`
const electron = (await import('electron')).default
const child = spawn(electron, ['.'], { stdio: 'inherit', env: { ...process.env, STUDYDESK_DEV_URL: url } })
child.on('close', async (code) => {
  await server.close()
  process.exit(code ?? 0)
})
