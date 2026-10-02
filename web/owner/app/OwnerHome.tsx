import { useSession } from './session'

export function OwnerHome() {
  const { logout } = useSession()
  return (
    <main id="main" className="mx-auto max-w-[60rem] px-4 py-10">
      <h1 className="m-0 text-2xl font-semibold">Owner</h1>
      <button type="button" onClick={logout} className="mt-6 h-10 rounded-md border border-rule-strong px-4 text-sm">
        Sign out
      </button>
    </main>
  )
}
