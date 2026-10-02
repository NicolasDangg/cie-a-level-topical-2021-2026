import { type ReactNode } from 'react'
import { Link } from 'react-router'
import { ThemeMenu } from '../../src/components/ThemeMenu'
import { useSession } from './session'

/** Owner page frame: home, new set, theme, sign out. */
export function OwnerShell({ title, children }: { title: string; children: ReactNode }) {
  const { logout } = useSession()
  return (
    <div className="min-h-dvh bg-desk text-ink">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-paper focus:px-3 focus:py-2">
        Skip to content
      </a>
      <header className="sticky top-0 z-30 border-b border-rule bg-desk" data-print="hide">
        <div className="mx-auto flex h-14 max-w-[90rem] items-center gap-3 px-4 sm:px-6">
          <Link to="/" className="text-lg font-semibold text-ink no-underline">
            Owner
          </Link>
          <span aria-hidden className="text-ink-muted">
            /
          </span>
          <span className="min-w-0 flex-1 truncate text-sm">{title}</span>
          <Link to="/practice" className="text-sm text-ink no-underline hover:underline max-sm:hidden">
            New set
          </Link>
          <ThemeMenu />
          <button type="button" onClick={logout} className="h-9 rounded-md px-2 text-sm text-ink-muted hover:bg-surface hover:text-ink">
            Sign out
          </button>
        </div>
      </header>
      {children}
    </div>
  )
}
