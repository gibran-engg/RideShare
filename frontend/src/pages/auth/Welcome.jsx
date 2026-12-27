import { useState } from 'react'
import { startSignIn } from '../../api/auth'
import SupabaseSignIn from './SupabaseSignIn'
import { useSession } from '../../context/session'
import { ErrorText } from '../../components/common/ErrorText'

const FEATURES = [
  ['ri-shield-check-line', 'OTP-verified pickups, live trip sharing and SOS'],
  ['ri-chat-private-line', 'Chat with your driver without sharing your number'],
  ['ri-steering-2-line', 'Drive with us: get verified and go online'],
]

/** A glass card previewing a live trip, so the first screen shows what the app does. */
function TripPreview() {
  return (
    <div className="relative mt-8 animate-fade-up rounded-3xl border border-white/15 bg-white/10 p-4 shadow-float backdrop-blur-md">
      <div className="flex items-center justify-between">
        <span className="eyebrow flex items-center gap-2 !text-emerald-300">
          <span className="live-dot" /> Driver on the way
        </span>
        <span className="num text-xs text-neutral-300">ETA 4 min</span>
      </div>
      <svg viewBox="0 0 300 70" className="my-3 h-16 w-full" aria-hidden="true">
        <path d="M8 56 C 60 56, 70 14, 130 18 S 220 62, 292 14" fill="none" stroke="rgba(255,255,255,0.18)" strokeWidth="3" strokeLinecap="round" />
        <path d="M8 56 C 60 56, 70 14, 130 18" fill="none" stroke="#818CF8" strokeWidth="3" strokeLinecap="round" />
        <circle cx="8" cy="56" r="5" fill="#34D399" />
        <circle cx="130" cy="18" r="7" fill="#6366F1" stroke="white" strokeWidth="2.5" />
        <rect x="285" y="7" width="14" height="14" rx="3" fill="white" />
      </svg>
      <div className="flex items-end justify-between">
        <div>
          <p className="text-sm font-medium text-white">Ghatkopar → BKC</p>
          <p className="num text-xs text-neutral-300">7.1 km · Car</p>
        </div>
        <p className="num text-2xl font-semibold text-white">₹262</p>
      </div>
    </div>
  )
}

/** First screen: sign in with Google, or with email and password (or create an account), all through Auth0. */
export default function Welcome() {
  const { config, error: configError } = useSession()
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const isDev = config?.auth.provider === 'mock'
  const isDemo = Boolean(config?.demoMode)
  // The demo with the test-account picker. A demo that has Auth0 configured shows the real sign-in instead.
  const isPickerDemo = isDemo && isDev

  async function signIn(options) {
    setBusy(true)
    setError(null)
    try {
      await startSignIn(options)
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  return (
    <div className="hero-grid flex h-full flex-col text-white">
      <div className="flex flex-1 flex-col justify-center overflow-y-auto px-7 pt-10">
        <span className="eyebrow inline-flex w-fit items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1 !text-neutral-300">
          <span className="live-dot" /> Live in Mumbai
        </span>
        <h1 className="mt-5 text-[44px] font-semibold leading-[1.02] tracking-tight">
          Ride<span className="bg-gradient-to-r from-brand-300 to-signal-400 bg-clip-text text-transparent">Share</span>
        </h1>
        <p className="mt-3 max-w-[18rem] text-[17px] leading-snug text-neutral-300">Rides across the city in minutes. Bike, auto or car.</p>
        <TripPreview />
        <ul className="mt-6 space-y-3 text-sm text-neutral-300">
          {FEATURES.map(([icon, text]) => (
            <li key={text} className="flex items-center gap-3">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-base text-brand-200">
                <i className={icon} />
              </span>
              {text}
            </li>
          ))}
        </ul>
      </div>
      <div className="relative z-10 mt-6 space-y-3 rounded-t-[28px] bg-white p-6 pb-7 text-ink shadow-pop">
        {config?.auth.provider === 'supabase' ? (
          <SupabaseSignIn />
        ) : isPickerDemo ? (
          <>
            <button className="btn-primary w-full" disabled={busy || !config} onClick={() => signIn()}>
              <i className="ri-play-circle-line text-lg" /> Try the demo
            </button>
            <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs leading-relaxed text-amber-800">
              Demo mode: pick a test account (rider, driver or a brand-new one) and look around. Everything here is fake data and may be reset at any
              time. The admin console is at{' '}
              <a className="font-medium underline" href={config.adminUrl}>
                {config.adminUrl.replace(/^https?:\/\//, '')}
              </a>
              .
            </p>
          </>
        ) : (
          <>
            <button className="btn-primary w-full" disabled={busy || !config} onClick={() => signIn({ connection: 'google-oauth2' })}>
              <i className="ri-google-fill text-lg" /> Continue with Google
            </button>
            {/* Placeholder only: Sign in with Apple needs a paid Apple Developer account, which this project doesn't have. */}
            <button
              className="btn-secondary w-full cursor-not-allowed opacity-60"
              disabled
              aria-describedby="apple-note"
              title="Not available: needs an Apple Developer account"
            >
              <i className="ri-apple-fill text-lg" /> Continue with Apple
            </button>
            <p id="apple-note" className="-mt-1 text-center text-xs text-neutral-500">
              Apple sign-in isn&apos;t available in this demo: it needs a paid Apple Developer account.
            </p>
            <button className="btn-secondary w-full" disabled={busy || !config} onClick={() => signIn()}>
              <i className="ri-mail-line text-lg" /> Sign in with email
            </button>
            <button className="w-full py-2 text-sm font-medium text-brand-600 underline decoration-brand-300 underline-offset-4" disabled={busy || !config} onClick={() => signIn({ signup: true })}>
              New here? Create an account
            </button>
            {isDemo && (
              <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs leading-relaxed text-amber-800">
                <p>
                  Demo: sign-in is real (Auth0) and your role comes from the token. The data is fake and may be reset at any time, and the SMS code is shown on
                  screen instead of being sent, so please don&apos;t enter real personal details.
                </p>
                {config.demoHint && <p className="whitespace-pre-line font-medium">{config.demoHint}</p>}
                <p>
                  Admin console:{' '}
                  <a className="font-medium underline" href={config.adminUrl}>
                    {config.adminUrl.replace(/^https?:\/\//, '')}
                  </a>
                </p>
              </div>
            )}
            {isDev && !isDemo && (
              <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs leading-relaxed text-amber-800">
                Development mode: Auth0 isn&apos;t configured, so these open the dev sign-in, where you pick a test account. Set AUTH0_* in backend/.env for real Google and
                email sign-in.
              </p>
            )}
          </>
        )}
        <ErrorText error={error || configError} />
      </div>
    </div>
  )
}
