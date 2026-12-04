import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import App from './App.tsx'
import { createDevPlatform } from './platform/devPlatform.ts'
import { memoryKV } from './platform/kv.ts'

describe('App (A0 shell)', () => {
  it('shows the platform, its capabilities and the usage note', async () => {
    const platform = await createDevPlatform({ storeKV: memoryKV(), fileKV: memoryKV(), unavailable: ['assets'] })
    render(<App platform={platform} />)
    expect(screen.getByText('Tutor uses your Claude plan')).toBeInTheDocument()
    expect(screen.getByText('dev mock')).toBeInTheDocument()
    expect(screen.getByTestId('cap-sample')).toHaveTextContent('available')
    expect(screen.getByTestId('cap-assets')).toHaveTextContent(/unavailable: Uploading PDFs needs edit access/)
    expect(screen.getByRole('heading', { name: /Dev panel/ })).toBeInTheDocument()
  })
})
