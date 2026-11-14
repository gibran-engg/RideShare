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
    <div className="mt-4 rounded-2xl bg-black p-4 text-center text-white">
      <p className="text-sm text-neutral-300">Your trip OTP</p>
      {expired ? (
        <p className="my-2 text-lg font-semibold">Your code expired</p>
      ) : (
        <p className="my-1 font-mono text-4xl font-bold tracking-[0.4em]" aria-label={`OTP ${ride.otp.split('').join(' ')}`}>
          {ride.otp}
        </p>
      )}
      <div className="flex items-center justify-between text-sm text-neutral-300">
        <span>{expired ? 'Ask for a new one' : `Expires in ${minutes}:${seconds}`}</span>
        <button className="font-semibold text-white underline" disabled={busy} onClick={onNewCode}>
          New code
        </button>
      </div>
    </div>
  )
}
