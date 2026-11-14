import { rupees } from '../../utils/format'

export function FareBreakdown({ breakdown }) {
  return (
    <dl className="mt-2 grid grid-cols-2 gap-y-1 rounded-xl bg-neutral-50 p-3 text-sm">
      <dt className="text-neutral-500">Base fare</dt>
      <dd className="text-right">{rupees(breakdown.base)}</dd>
      <dt className="text-neutral-500">Distance</dt>
      <dd className="text-right">{rupees(breakdown.distanceCharge)}</dd>
      <dt className="text-neutral-500">Time</dt>
      <dd className="text-right">{rupees(breakdown.timeCharge)}</dd>
      {breakdown.minimumApplied && (
        <>
          <dt className="text-neutral-500">Minimum fare applies</dt>
          <dd />
        </>
      )}
      <dt className="text-neutral-500">{breakdown.segmentLabel || 'Pricing'}</dt>
      <dd className="text-right">×{breakdown.multiplier}</dd>
      <dt className="font-semibold">Total</dt>
      <dd className="text-right font-semibold">{rupees(breakdown.fare)}</dd>
    </dl>
  )
}
