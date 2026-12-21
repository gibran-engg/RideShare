import { rupees } from '../../utils/format'

export function FareBreakdown({ breakdown }) {
  return (
    <dl className="mt-2 grid grid-cols-2 gap-y-1.5 rounded-2xl border border-neutral-200 bg-neutral-50 p-3.5 text-sm">
      <dt className="text-neutral-500">Base fare</dt>
      <dd className="num text-right">{rupees(breakdown.base)}</dd>
      <dt className="text-neutral-500">Distance</dt>
      <dd className="num text-right">{rupees(breakdown.distanceCharge)}</dd>
      <dt className="text-neutral-500">Time</dt>
      <dd className="num text-right">{rupees(breakdown.timeCharge)}</dd>
      {breakdown.minimumApplied && (
        <>
          <dt className="text-neutral-500">Minimum fare applies</dt>
          <dd />
        </>
      )}
      <dt className="text-neutral-500">{breakdown.segmentLabel || 'Pricing'}</dt>
      <dd className="num text-right">×{breakdown.multiplier}</dd>
      <dt className="mt-1 border-t border-neutral-200 pt-2 font-semibold">Total</dt>
      <dd className="num mt-1 border-t border-neutral-200 pt-2 text-right font-semibold">{rupees(breakdown.fare)}</dd>
    </dl>
  )
}
