import { useState } from 'react'
import { api } from '../../api/client'
import { ErrorText } from '../../components/common/ErrorText'
import { Steps } from './Steps'

export function VerifyStep({ me, onSaved }) {
  const [code, setCode] = useState('')
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)
  const [busy, setBusy] = useState(false)

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await api('/onboarding/verify', { method: 'POST', body: { code } })
      await onSaved()
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  async function resend() {
    setError(null)
    try {
      await api('/onboarding/resend', { method: 'POST' })
      await onSaved()
      setNotice('A new code is on its way.')
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <form onSubmit={submit}>
      <Steps current={1} />
      <h1 className="mb-1 text-[28px] font-semibold tracking-tight">Enter the code</h1>
      <p className="mb-6 text-neutral-600">We sent a 6-digit code to {me.user.phone}.</p>
      {me.devSms && <p className="num mb-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">Development: {me.devSms}</p>}
      <input
        className="input num mb-4 py-4 text-center text-3xl tracking-[0.5em]"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        value={code}
        onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
        aria-label="SMS code"
      />
      <ErrorText error={error} />
      {notice && <p className="mt-2 text-sm text-emerald-700">{notice}</p>}
      <button className="btn-primary mt-4 w-full" disabled={busy || code.length !== 6}>
        Verify
      </button>
      <button type="button" className="mt-3 w-full py-2 text-sm font-medium text-brand-600 underline decoration-brand-300 underline-offset-4" onClick={resend}>
        Send a new code
      </button>
    </form>
  )
}
