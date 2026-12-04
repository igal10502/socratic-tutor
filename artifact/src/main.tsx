import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import './index.css'
import { createPlatform } from './platform/index.ts'

const root = createRoot(document.getElementById('root')!)

createPlatform().then(
  (platform) =>
    root.render(
      <StrictMode>
        <App platform={platform} />
      </StrictMode>,
    ),
  (e: unknown) => {
    const p = document.createElement('p')
    p.textContent = `StudyDesk could not start: ${e instanceof Error ? e.message : String(e)}`
    document.getElementById('root')!.replaceChildren(p)
  },
)
