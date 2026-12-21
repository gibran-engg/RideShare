import { useEffect } from 'react'
import { useSession } from '../../context/session'

/** Admins use the admin website (verification, rides, payments), not the rider/driver app. */
export default function AdminRedirect() {
  const { config, signOut } = useSession()
  // Auth0 already knows this browser, so the admin site signs in without asking again.
  const target = config ? `${config.adminUrl}/auth/${config.auth.provider}` : null

  useEffect(() => {
    if (target) window.location.replace(target)
  }, [target])

  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-ink font-mono text-lg font-bold text-white">R</span>
      <h1 className="text-xl font-semibold tracking-tight">Taking you to the admin dashboard…</h1>
      <p className="text-sm text-neutral-500">Admin accounts manage trips, drivers and payments on the admin website.</p>
      {target && (
        <a href={target} className="btn-primary">
          Open admin dashboard
        </a>
      )}
      <button className="text-sm font-medium text-neutral-500 transition hover:text-ink" onClick={signOut}>
        Sign out
      </button>
    </div>
  )
}
