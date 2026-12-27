import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  confirmEmailCode,
  emailSignIn,
  emailSignUp,
  googleSignIn,
  resendEmailCode,
  resetPasswordWithCode,
  sendResetCode,
} from '../../api/auth'
import { ErrorText } from '../../components/common/ErrorText'
import { useSession } from '../../context/session'

const linkClass = 'w-full py-2 text-sm font-medium text-brand-600 underline decoration-brand-300 underline-offset-4'

/**
 * The sign-in sheet for Supabase Auth: Google, or an email and password. A new account confirms its email with a
 * 6-digit code before anything else, then lands in onboarding. Views:
 *   start → login | signup → code (confirm the new account) ; login → forgot → reset (code + new password)
 */
export default function SupabaseSignIn() {
  const { refreshMe } = useSession()
  const [view, setView] = useState('start')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)
  const [busy, setBusy] = useState(false)

  function go(next) {
    setView(next)
    setError(null)
    setNotice(null)
    setCode('')
  }

  /** Runs one step; a failure shows its message and leaves the form as it was. */
  async function run(step) {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await step()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  // The session now exists: loading the account switches the app to onboarding or the map.
  const finish = () => refreshMe()

  const google = () => run(googleSignIn)

  const login = (e) => {
    e.preventDefault()
    run(async () => {
      try {
        await emailSignIn(email, password)
      } catch (err) {
        if (err.code === 'email_not_confirmed') {
          await resendEmailCode(email)
          setView('code')
          setNotice('This email isn’t confirmed yet. We sent you a new code.')
          return
        }
        throw err
      }
      await finish()
    })
  }

  const signup = (e) => {
    e.preventDefault()
    if (password.length < 8) return setError('Use at least 8 characters for the password.')
    run(async () => {
      const result = await emailSignUp({ email, password, name: name.trim() })
      if (result === 'signed-in') return finish()
      setView('code')
      setCode('')
      setNotice(`We emailed a 6-digit code to ${email}.`)
    })
  }

  const confirm = (e) => {
    e.preventDefault()
    run(async () => {
      await confirmEmailCode(email, code)
      await finish()
    })
  }

  const resend = () =>
    run(async () => {
      await resendEmailCode(email)
      setNotice('A new code is on its way.')
    })

  const forgot = (e) => {
    e.preventDefault()
    run(async () => {
      await sendResetCode(email)
      setView('reset')
      setCode('')
      setNotice(`If ${email} has an account, we emailed it a 6-digit code.`)
    })
  }

  const reset = (e) => {
    e.preventDefault()
    if (password.length < 8) return setError('Use at least 8 characters for the new password.')
    run(async () => {
      await resetPasswordWithCode(email, code, password)
      await finish()
    })
  }

  const emailField = (
    <div>
      <label className="label" htmlFor="auth-email">
        Email
      </label>
      <input id="auth-email" className="input" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value.trim())} />
    </div>
  )
  const passwordField = (label, autoComplete) => (
    <div>
      <label className="label" htmlFor="auth-password">
        {label}
      </label>
      <input
        id="auth-password"
        className="input"
        type="password"
        autoComplete={autoComplete}
        required
        minLength={view === 'login' ? undefined : 8}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
    </div>
  )
  const codeField = (
    <input
      className="input num py-4 text-center text-3xl tracking-[0.5em]"
      inputMode="numeric"
      autoComplete="one-time-code"
      maxLength={6}
      required
      value={code}
      onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
      aria-label="6-digit code"
    />
  )
  const back = (to, label = 'Back') => (
    <button type="button" className={linkClass} onClick={() => go(to)}>
      {label}
    </button>
  )
  const feedback = (
    <>
      {notice && <p className="rounded-xl border border-emerald-100 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-800">{notice}</p>}
      <ErrorText error={error} />
    </>
  )

  if (view === 'login')
    return (
      <form className="space-y-3" onSubmit={login}>
        <h2 className="text-lg font-semibold tracking-tight">Log in</h2>
        {emailField}
        {passwordField('Password', 'current-password')}
        {feedback}
        <button className="btn-primary w-full" disabled={busy}>
          Log in
        </button>
        <button type="button" className={linkClass} onClick={() => go('forgot')}>
          Forgot your password?
        </button>
        <button type="button" className={linkClass} onClick={() => go('signup')}>
          New here? Create an account
        </button>
        {back('start')}
      </form>
    )

  if (view === 'signup')
    return (
      <form className="space-y-3" onSubmit={signup}>
        <h2 className="text-lg font-semibold tracking-tight">Create your account</h2>
        <div>
          <label className="label" htmlFor="auth-name">
            Full name
          </label>
          <input id="auth-name" className="input" autoComplete="name" required minLength={2} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        {emailField}
        {passwordField('Password (8+ characters)', 'new-password')}
        {feedback}
        <button className="btn-primary w-full" disabled={busy}>
          Create account
        </button>
        <p className="text-center text-xs text-neutral-500">
          We email you a code to confirm your address, then ask a few questions to set up your account. By continuing you accept our{' '}
          <Link className="underline" to="/privacy">
            privacy policy
          </Link>
          .
        </p>
        <button type="button" className={linkClass} onClick={() => go('login')}>
          Already have an account? Log in
        </button>
        {back('start')}
      </form>
    )

  if (view === 'code')
    return (
      <form className="space-y-3" onSubmit={confirm}>
        <h2 className="text-lg font-semibold tracking-tight">Confirm your email</h2>
        <p className="text-sm text-neutral-600">Enter the 6-digit code we sent to {email}. It can take a minute; check spam too.</p>
        {codeField}
        {feedback}
        <button className="btn-primary w-full" disabled={busy || code.length !== 6}>
          Confirm
        </button>
        <button type="button" className={linkClass} onClick={resend}>
          Send a new code
        </button>
        {back('signup', 'Wrong email? Go back')}
      </form>
    )

  if (view === 'forgot')
    return (
      <form className="space-y-3" onSubmit={forgot}>
        <h2 className="text-lg font-semibold tracking-tight">Reset your password</h2>
        <p className="text-sm text-neutral-600">We&apos;ll email you a 6-digit code.</p>
        {emailField}
        {feedback}
        <button className="btn-primary w-full" disabled={busy}>
          Send code
        </button>
        {back('login', 'Back to log in')}
      </form>
    )

  if (view === 'reset')
    return (
      <form className="space-y-3" onSubmit={reset}>
        <h2 className="text-lg font-semibold tracking-tight">Choose a new password</h2>
        {codeField}
        {passwordField('New password (8+ characters)', 'new-password')}
        {feedback}
        <button className="btn-primary w-full" disabled={busy || code.length !== 6}>
          Save and log in
        </button>
        {back('forgot')}
      </form>
    )

  return (
    <div className="space-y-3">
      <button className="btn-primary w-full" disabled={busy} onClick={google}>
        <i className="ri-google-fill text-lg" /> Continue with Google
      </button>
      {/* Placeholder only: Sign in with Apple needs a paid Apple Developer account, which this project doesn't have. */}
      <button className="btn-secondary w-full cursor-not-allowed opacity-60" disabled aria-describedby="apple-note" title="Not available: needs an Apple Developer account">
        <i className="ri-apple-fill text-lg" /> Continue with Apple
      </button>
      <p id="apple-note" className="-mt-1 text-center text-xs text-neutral-500">
        Apple sign-in isn&apos;t available yet: it needs a paid Apple Developer account.
      </p>
      <div className="flex items-center gap-3 py-1 text-xs uppercase tracking-widest text-neutral-400">
        <span className="h-px flex-1 bg-neutral-200" /> or <span className="h-px flex-1 bg-neutral-200" />
      </div>
      <button className="btn-secondary w-full" onClick={() => go('login')}>
        <i className="ri-mail-line text-lg" /> Log in with email
      </button>
      <button className={linkClass} onClick={() => go('signup')}>
        New here? Create an account
      </button>
      {feedback}
    </div>
  )
}
