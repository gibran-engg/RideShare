import { useState } from 'react'
import { api } from '../../api/client'
import { ErrorText } from '../../components/common/ErrorText'
import { Steps } from './Steps'

// Documents must still be valid tomorrow (India time), the same rule the server applies.
function tomorrowInIndia() {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())
  const next = new Date(`${today}T00:00:00Z`)
  next.setUTCDate(next.getUTCDate() + 1)
  return next.toISOString().slice(0, 10)
}

export function DriverStep({ me, onSaved }) {
  const driver = me.driver
  const [fields, setFields] = useState({
    licenseNumber: driver?.licenseNumber || '',
    licenseExpiry: driver?.licenseExpiry || '',
    vehicleType: driver?.vehicle.type || 'car',
    vehicleMake: driver?.vehicle.make || '',
    vehicleModel: driver?.vehicle.model || '',
    vehicleYear: driver?.vehicle.year || '',
    vehicleColor: driver?.vehicle.color || '',
    vehiclePlate: driver?.vehicle.plate || '',
    insuranceExpiry: driver?.insuranceExpiry || '',
  })
  const [files, setFiles] = useState({})
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const set = (key) => (e) => setFields({ ...fields, [key]: e.target.value })
  const resubmitting = Boolean(driver)

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const form = new FormData()
    for (const [key, value] of Object.entries(fields)) form.set(key, value)
    for (const [key, file] of Object.entries(files)) if (file) form.set(key, file)
    try {
      await api('/onboarding/driver', { method: 'POST', form })
      await onSaved()
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  const fileInput = (key, label) => (
    <label className="flex cursor-pointer items-center justify-between gap-3 rounded-2xl border border-dashed border-brand-300 bg-brand-50/50 px-4 py-3 transition hover:bg-brand-50">
      <span>
        <span className="block font-medium">{label}</span>
        <span className="block text-xs text-neutral-500">{files[key]?.name || (resubmitting ? 'Uploaded · choose a file to replace' : 'Photo (JPG/PNG) or PDF, up to 8 MB')}</span>
      </span>
      <i className="ri-upload-2-line text-xl text-brand-600" />
      <input
        type="file"
        accept="image/jpeg,image/png,application/pdf"
        className="sr-only"
        required={!resubmitting}
        onChange={(e) => setFiles({ ...files, [key]: e.target.files?.[0] || null })}
      />
    </label>
  )

  return (
    <form onSubmit={submit}>
      <Steps current={2} />
      <h1 className="mb-1 text-[28px] font-semibold tracking-tight">Your licence and vehicle</h1>
      <p className="mb-6 text-neutral-600">We check these before you can go online.</p>
      {driver?.verificationStatus === 'rejected' && (
        <p className="mb-4 rounded-xl border border-red-100 bg-red-50 px-3 py-2 text-sm text-red-700">
          Changes needed: {driver.rejectionReason}. Update the details below and submit again.
        </p>
      )}

      <h2 className="eyebrow mb-2">Driving licence</h2>
      <label className="label" htmlFor="licenseNumber">
        Licence number
      </label>
      <input id="licenseNumber" className="input mb-3 uppercase" placeholder="MH02 20190012345" value={fields.licenseNumber} onChange={set('licenseNumber')} required />
      <label className="label" htmlFor="licenseExpiry">
        Valid until
      </label>
      <input id="licenseExpiry" type="date" min={tomorrowInIndia()} className="input mb-3" value={fields.licenseExpiry} onChange={set('licenseExpiry')} required />
      {fileInput('licenseDoc', 'Photo of your licence')}

      <h2 className="eyebrow mb-2 mt-7">Vehicle</h2>
      <div className="mb-3 grid grid-cols-3 gap-2">
        {[
          ['bike', 'ri-motorbike-fill', 'Bike'],
          ['auto', 'ri-taxi-fill', 'Auto'],
          ['car', 'ri-car-fill', 'Car'],
        ].map(([value, icon, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={fields.vehicleType === value}
            onClick={() => setFields({ ...fields, vehicleType: value })}
            className={`rounded-2xl border py-3 transition ${fields.vehicleType === value ? 'border-brand-600 bg-brand-50 text-brand-700 ring-4 ring-brand-100' : 'border-neutral-200 bg-white hover:border-neutral-300'}`}
          >
            <i className={`${icon} text-xl`} />
            <p className="text-sm font-medium">{label}</p>
          </button>
        ))}
      </div>
      <div className="mb-3 grid grid-cols-2 gap-2">
        <div>
          <label className="label" htmlFor="vehicleMake">
            Make
          </label>
          <input id="vehicleMake" className="input" placeholder="Maruti" value={fields.vehicleMake} onChange={set('vehicleMake')} required />
        </div>
        <div>
          <label className="label" htmlFor="vehicleModel">
            Model
          </label>
          <input id="vehicleModel" className="input" placeholder="Swift" value={fields.vehicleModel} onChange={set('vehicleModel')} required />
        </div>
        <div>
          <label className="label" htmlFor="vehicleYear">
            Year
          </label>
          <input id="vehicleYear" className="input" inputMode="numeric" placeholder="2021" value={fields.vehicleYear} onChange={set('vehicleYear')} required />
        </div>
        <div>
          <label className="label" htmlFor="vehicleColor">
            Colour
          </label>
          <input id="vehicleColor" className="input" placeholder="White" value={fields.vehicleColor} onChange={set('vehicleColor')} />
        </div>
      </div>
      <label className="label" htmlFor="vehiclePlate">
        Registration (RC) number
      </label>
      <input id="vehiclePlate" className="input mb-3 uppercase" placeholder="MH 02 AB 1234" value={fields.vehiclePlate} onChange={set('vehiclePlate')} required />
      {fileInput('rcDoc', 'Photo of the RC')}

      <h2 className="eyebrow mb-2 mt-7">Insurance</h2>
      <label className="label" htmlFor="insuranceExpiry">
        Valid until
      </label>
      <input id="insuranceExpiry" type="date" min={tomorrowInIndia()} className="input mb-3" value={fields.insuranceExpiry} onChange={set('insuranceExpiry')} required />
      {fileInput('insuranceDoc', 'Insurance certificate')}

      <ErrorText error={error} />
      <button className="btn-primary mt-6 w-full" disabled={busy}>
        {busy ? 'Uploading…' : 'Submit for approval'}
      </button>
    </form>
  )
}
