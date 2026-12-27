import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import * as auth from '../../api/auth'
import { useSession } from '../../context/session'

/** Auth0 (or the dev sign-in) sends the browser back here with a code to swap for tokens. */
export default function AuthCallback() {
  const { refreshMe } = useSession()
  const navigate = useNavigate()
  const [error, setError] = useState(null)
  const started = useRef(false)

  useEffect(() => {
    // The code works once; React may run effects twice in development.
    if (started.current) return
    started.current = true
    const toNextStep = (me) => navigate(me.next === 'ready' ? '/home' : '/onboarding', { replace: true })
    auth
      .finishSignIn(window.location.search)
      .then(refreshMe)
      .then(toNextStep)
      .catch((err) => {
        // A reload or the back button on this page replays a code that was already used. If the person is
        // in fact signed in, carry on instead of telling them the link is no longer valid.
        if (!auth.hasSession()) return setError(err.message)
        refreshMe().then(toNextStep).catch(() => setError(err.message))
      })
  }, [navigate, refreshMe])

  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 p-8 text-center">
      {error ? (
        <>
          <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-red-50 text-2xl text-red-600"><i className="ri-error-warning-line" /></span>
          <p className="text-xl font-semibold tracking-tight">Sign-in didn&apos;t work</p>
          <p className="text-neutral-600">{error}</p>
          <Link to="/" className="btn-primary">
            Try again
          </Link>
        </>
      ) : (
        <>
          <span className="h-1.5 w-32 overflow-hidden rounded-full bg-neutral-100">
            <span className="block h-full w-1/3 animate-scan rounded-full bg-gradient-to-r from-brand-500 to-signal-500" />
          </span>
          <p className="eyebrow">Signing you in</p>
        </>
      )}
    </div>
  )
}
