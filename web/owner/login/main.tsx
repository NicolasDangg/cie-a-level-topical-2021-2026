import '../theme-init'
import '../owner.css'

import * as Dialog from '@radix-ui/react-dialog'
import { StrictMode, useId, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'

// The neutral key box at /owner. It holds no owner code: after the server
// accepts the key, reloading the same URL returns the owner app instead.

const MESSAGES: Record<string, string> = {
  invalid_key: "That key didn't work.",
  rate_limited: 'Too many attempts. Try again later.',
}
const GENERIC = "Couldn't sign in right now. Try again later."

function KeyBox() {
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fieldId = useId()
  const errorId = useId()

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy || !key) return
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/owner/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key }),
        credentials: 'same-origin',
      })
      if (res.ok) {
        setKey('')
        window.location.reload()
        return
      }
      const body = await res.json().catch(() => null)
      setError(MESSAGES[body?.error?.code] ?? GENERIC)
    } catch {
      setError(GENERIC)
    }
    setBusy(false)
  }

  return (
    <Dialog.Root open modal>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-desk" />
        <Dialog.Content
          onEscapeKeyDown={(e) => e.preventDefault()}
          onPointerDownOutside={(e) => e.preventDefault()}
          onInteractOutside={(e) => e.preventDefault()}
          aria-describedby={undefined}
          className="fixed left-1/2 top-1/2 w-[min(24rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 rounded-lg border border-rule bg-paper p-6 text-ink shadow-sheet"
        >
          <Dialog.Title className="m-0 text-lg font-semibold">Sign in</Dialog.Title>
          <form onSubmit={submit} className="mt-4 flex flex-col gap-3">
            <label htmlFor={fieldId} className="text-sm font-medium">
              Key
            </label>
            <input
              id={fieldId}
              type="password"
              autoComplete="current-password"
              autoFocus
              value={key}
              onChange={(e) => setKey(e.target.value)}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? errorId : undefined}
              className="h-10 rounded-md border border-rule-strong bg-field px-3 font-mono text-sm text-ink focus:outline-2 focus:outline-accent"
            />
            <p id={errorId} role="alert" className="m-0 min-h-5 text-sm text-mark">
              {error}
            </p>
            <button type="submit" disabled={busy || !key} className="h-10 rounded-md bg-ink text-sm font-medium text-desk disabled:opacity-50">
              {busy ? 'Signing in…' : 'Continue'}
            </button>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <KeyBox />
  </StrictMode>,
)
