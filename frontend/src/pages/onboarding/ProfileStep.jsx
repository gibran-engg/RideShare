import { useState } from 'react'
import { api } from '../../api/client'
import { ErrorText } from '../../components/common/ErrorText'
import { Steps } from './Steps'

export function ProfileStep({ me, onSaved }) {
  const [role, setRole] = useState(me.user.role || '')
  const [name, setName] = useState(me.user.name || '')
  const [phone, setPhone] = useState((me.user.phone || '').replace(/^\+91/, ''))
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await api('/onboarding/profile', { method: 'POST', body: { role, name, phone } })
      await onSaved()
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit}>
      <Steps current={0} />
      <h1 className="mb-1 text-[28px] font-semibold tracking-tight">Welcome{me.user.name ? `, ${me.user.name.split(' ')[0]}` : ''}!</h1>
      <p className="mb-6 text-neutral-600">How will you use RideShare?</p>
      <div className="mb-5 grid grid-cols-2 gap-3">
        {[
          ['rider', 'ri-user-location-line', 'Ride', 'Book bikes, autos and cars'],
          ['driver', 'ri-steering-2-line', 'Drive', 'Earn by giving rides'],
        ].map(([value, icon, label, hint]) => (
          <button
            key={value}
            type="button"
            disabled={Boolean(me.user.role) && me.user.role !== value}
            aria-pressed={role === value}
            onClick={() => setRole(value)}
            className={`rounded-2xl border p-4 text-left transition disabled:opacity-40 ${role === value ? 'border-brand-600 bg-brand-50 ring-4 ring-brand-100' : 'border-neutral-200 bg-white hover:border-neutral-300'}`}
          >
            <span className={`flex h-10 w-10 items-center justify-center rounded-xl text-xl ${role === value ? 'bg-brand-600 text-white' : 'bg-neutral-100'}`}>
              <i className={icon} />
            </span>
            <p className="mt-2 font-semibold">{label}</p>
            <p className="text-xs text-neutral-500">{hint}</p>
          </button>
        ))}
      </div>
      <label className="label" htmlFor="name">
        Full name
      </label>
      <input id="name" className="input mb-4" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required />
      <label className="label" htmlFor="phone">
        Mobile number
      </label>
      <div className="mb-2 flex gap-2">
        <span className="input w-auto shrink-0">+91</span>
        <input id="phone" className="input" inputMode="tel" placeholder="98765 43210" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel-national" required />
      </div>
      <p className="mb-6 text-xs text-neutral-500">We&apos;ll text you a code to confirm it.</p>
      <ErrorText error={error} />
      <button className="btn-primary mt-2 w-full" disabled={busy || !role}>
        Continue
      </button>
    </form>
  )
}
