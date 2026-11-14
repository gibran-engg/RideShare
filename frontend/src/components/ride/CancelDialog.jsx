import { useState } from 'react'

const RIDER_REASONS = ['Driver is taking too long', 'Driver asked me to cancel', 'Booked by mistake', 'Plans changed', 'Found another ride']
const DRIVER_REASONS = ["Rider isn't answering", 'Pickup is too far', 'Vehicle problem', 'Rider asked me to cancel']

/** Pick a reason, then confirm; warns the rider about the fee once the driver has arrived. */
export function CancelDialog({ role, fee, onConfirm, onClose, busy }) {
  const reasons = role === 'driver' ? DRIVER_REASONS : RIDER_REASONS
  const [reason, setReason] = useState(reasons[0])
  return (
    <div className="absolute inset-0 z-50 flex items-end bg-black/40" role="dialog" aria-label="Cancel ride">
      <div className="w-full rounded-t-3xl bg-white p-5">
        <h3 className="mb-1 text-xl font-semibold">{role === 'driver' ? 'Release this ride?' : 'Cancel this ride?'}</h3>
        {role === 'driver' && <p className="mb-3 text-sm text-neutral-600">The rider will be matched with another driver.</p>}
        {fee > 0 && <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">Your driver has arrived, so a ₹{fee} cancellation fee applies.</p>}
        <div className="mb-4 flex flex-col gap-2">
          {reasons.map((item) => (
            <label key={item} className="flex items-center gap-3 rounded-xl border border-neutral-200 px-3 py-3">
              <input type="radio" name="reason" checked={reason === item} onChange={() => setReason(item)} />
              {item}
            </label>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button className="btn-secondary" onClick={onClose}>
            Keep ride
          </button>
          <button className="btn-danger" disabled={busy} onClick={() => onConfirm(reason)}>
            {role === 'driver' ? 'Release' : 'Cancel ride'}
          </button>
        </div>
      </div>
    </div>
  )
}
