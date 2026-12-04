import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import './index.css'
import { createPlatform } from './platform/index.ts'

// Theme: keep a data-theme the host set; otherwise follow the system setting.
const root = document.documentElement
if (!root.dataset.theme && typeof matchMedia === 'function') {
  const mq = matchMedia('(prefers-color-scheme: dark)')
  const apply = () => (root.dataset.theme = mq.matches ? 'dark' : 'light')
  apply()
  mq.addEventListener?.('change', apply)
}

const container = document.getElementById('root')!
const reactRoot = createRoot(container)

createPlatform().then(
  (platform) =>
    reactRoot.render(
      <StrictMode>
        <App platform={platform} />
      </StrictMode>,
    ),
  (e: unknown) => {
    const p = document.createElement('p')
    p.textContent = `StudyDesk could not start: ${e instanceof Error ? e.message : String(e)}`
    container.replaceChildren(p)
  },
)
