import { useEffect, useState } from 'react'

/** The trip OTP with a countdown to its expiry, and a button for a new one. */
export function OtpCard({ ride, busy, onNewCode }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const left = ride.otpExpiresAt ? Math.max(0, Date.parse(ride.otpExpiresAt) - now) : 0
  const expired = !ride.otp || left === 0
  const minutes = Math.floor(left / 60000)
  const seconds = String(Math.floor((left % 60000) / 1000)).padStart(2, '0')
  return (
    <div className="hero-grid mt-4 rounded-3xl p-4 text-center text-white shadow-float">
      <p className="eyebrow !text-brand-200">Your trip OTP</p>
      {expired ? (
        <p className="my-3 text-lg font-semibold">Your code expired</p>
      ) : (
        <p className="my-3 flex justify-center gap-2" aria-label={`OTP ${ride.otp.split('').join(' ')}`}>
          {ride.otp.split('').map((digit, index) => (
            <span key={index} className="num flex h-14 w-12 items-center justify-center rounded-xl border border-white/15 bg-white/10 text-3xl font-semibold backdrop-blur">
              {digit}
            </span>
          ))}
        </p>
      )}
      <div className="flex items-center justify-between text-sm text-neutral-300">
        <span className="num">{expired ? 'Ask for a new one' : `Expires in ${minutes}:${seconds}`}</span>
        <button className="font-semibold text-white underline decoration-white/40 underline-offset-4" disabled={busy} onClick={onNewCode}>
          New code
        </button>
      </div>
    </div>
  )
}
