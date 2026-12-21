import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useLiveUpdates } from '../../hooks/useLiveUpdates'
import { useSession } from '../../context/session'
import { DriverStep } from './DriverStep'
import { PendingStep } from './PendingStep'
import { ProfileStep } from './ProfileStep'
import { VerifyStep } from './VerifyStep'

/**
 * Setting up an account, step by step (the API says which step is next):
 *   profile → verify (SMS code) → driver (licence, vehicle, insurance, documents) → pending → ready
 */
export default function Onboarding() {
  const { me, refreshMe, signOut } = useSession()
  const navigate = useNavigate()
  const next = me?.next

  useEffect(() => {
    if (next === 'ready') navigate('/home', { replace: true })
  }, [next, navigate])

  // Waiting for approval: the screen updates by itself when an admin decides.
  useLiveUpdates(() => {
    if (next === 'pending') refreshMe()
  })

  if (!me) return null
  return (
    <div className="h-full overflow-y-auto px-6 pb-10 pt-8">
      <div className="mb-7 flex items-center justify-between">
        <span className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-ink font-mono text-sm font-bold text-white">R</span>
          <span className="text-lg font-semibold tracking-tight">RideShare</span>
        </span>
        <button className="text-sm font-medium text-neutral-500 transition hover:text-ink" onClick={signOut}>
          Sign out
        </button>
      </div>
      {next === 'profile' && <ProfileStep me={me} onSaved={refreshMe} />}
      {next === 'verify' && <VerifyStep me={me} onSaved={refreshMe} />}
      {(next === 'driver' || next === 'rejected') && <DriverStep me={me} onSaved={refreshMe} />}
      {next === 'pending' && <PendingStep me={me} />}
    </div>
  )
}
