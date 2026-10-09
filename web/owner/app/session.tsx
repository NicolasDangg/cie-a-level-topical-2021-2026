import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'

// The owner session as the app sees it. The cookie is HttpOnly, so the app
// only learns about the session from the server: /owner/api/session on load,
// on focus and every minute, and any 401 from an owner API call. When the
// session ends, every protected view unmounts (clearing in-memory results and
// diagnostics) and the page reloads into the key box.

export class OwnerApiError extends Error {
  readonly status: number
  readonly code: string
  readonly retryAfter: number | null
  constructor(status: number, code: string, message: string, retryAfter: number | null = null) {
    super(message)
    this.status = status
    this.code = code
    this.retryAfter = retryAfter
  }
}

type SessionState = { status: 'checking' } | { status: 'active'; expiresAt: number } | { status: 'ended' }

type SessionApi = {
  state: SessionState
  logout: () => Promise<void>
  /** Calls an owner API route; a 401 ends the session everywhere. */
  api: <T>(name: string, init?: { method?: 'GET' | 'POST'; body?: unknown; signal?: AbortSignal }) => Promise<T>
}

const SessionContext = createContext<SessionApi | null>(null)

// oxlint-disable-next-line react/only-export-components -- hook belongs with its provider
export function useSession(): SessionApi {
  const value = use(SessionContext)
  if (!value) throw new Error('useSession outside SessionProvider')
  return value
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<SessionState>({ status: 'checking' })
  const ended = useRef(false)

  const end = useCallback(() => {
    if (ended.current) return
    ended.current = true
    setState({ status: 'ended' })
  }, [])

  const api = useCallback(
    async <T,>(name: string, init: { method?: 'GET' | 'POST'; body?: unknown; signal?: AbortSignal } = {}): Promise<T> => {
      if (ended.current) throw new OwnerApiError(401, 'unauthenticated', 'Signed out')
      let res: Response
      try {
        res = await fetch(`/owner/api/${name}`, {
          method: init.method ?? 'GET',
          headers: init.body === undefined ? undefined : { 'Content-Type': 'application/json' },
          body: init.body === undefined ? undefined : JSON.stringify(init.body),
          credentials: 'same-origin',
          cache: 'no-store',
          signal: init.signal,
        })
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') throw err
        throw new OwnerApiError(0, 'network', "Couldn't reach the server.")
      }
      const body = await res.json().catch(() => null)
      if (res.status === 401) {
        end()
        throw new OwnerApiError(401, 'unauthenticated', 'Signed out')
      }
      if (!res.ok) {
        const retry = Number(res.headers.get('retry-after'))
        throw new OwnerApiError(res.status, body?.error?.code ?? 'http_error', body?.error?.message ?? `Request failed (${res.status})`, Number.isFinite(retry) && retry > 0 ? retry : null)
      }
      return body as T
    },
    [end],
  )

  const check = useCallback(() => {
    api<{ expiresAt: number }>('session').then(
      ({ expiresAt }) => setState((s) => (s.status === 'active' && s.expiresAt === expiresAt ? s : { status: 'active', expiresAt })),
      () => {},
    )
  }, [api])

  useEffect(() => {
    check()
    const timer = window.setInterval(check, 60_000)
    window.addEventListener('focus', check)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', check)
    }
  }, [check])

  // Expire on time even if no request notices.
  useEffect(() => {
    if (state.status !== 'active') return
    const timer = window.setTimeout(end, Math.max(0, state.expiresAt - Date.now()))
    return () => window.clearTimeout(timer)
  }, [state, end])

  // Back to the key box. History stays on the device (see attempts store).
  useEffect(() => {
    if (state.status === 'ended') window.location.replace('/owner/')
  }, [state.status])

  const logout = useCallback(async () => {
    await fetch('/owner/api/logout', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => {})
    end()
  }, [end])

  const value = useMemo(() => ({ state, logout, api }), [state, logout, api])
  return <SessionContext value={value}>{state.status === 'active' ? children : null}</SessionContext>
}
