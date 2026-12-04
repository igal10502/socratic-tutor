import { useCallback, useState, type ReactNode } from 'react'
import { ConfirmDialog, type Ask } from './ConfirmDialog.tsx'

/** `const [dialog, confirm] = useConfirm()`; render `dialog`, then `if (await confirm({...}))`. */
export function useConfirm(): [ReactNode, (a: Omit<Ask, 'resolve'>) => Promise<boolean>] {
  const [ask, setAsk] = useState<Ask | null>(null)
  const confirm = useCallback(
    (a: Omit<Ask, 'resolve'>) => new Promise<boolean>((resolve) => setAsk({ ...a, resolve })),
    [],
  )
  const close = (ok: boolean) => {
    ask?.resolve(ok)
    setAsk(null)
  }
  return [ask ? <ConfirmDialog ask={ask} onClose={close} /> : null, confirm]
}

