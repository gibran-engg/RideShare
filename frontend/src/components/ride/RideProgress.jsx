const STEPS = [
  { status: 'requested', label: 'Finding' },
  { status: 'accepted', label: 'On the way' },
  { status: 'arrived', label: 'Arrived' },
  { status: 'in_progress', label: 'On trip' },
  { status: 'completed', label: 'Done' },
]

/** Finding driver → on the way → arrived → on trip → done. */
export function RideProgress({ status }) {
  const current = STEPS.findIndex((step) => step.status === status)
  return (
    <ol className="mb-4 flex items-center gap-1" aria-label="Ride progress">
      {STEPS.map((step, index) => (
        <li key={step.status} className="flex-1">
          <div className={`h-1.5 rounded-full ${index <= current ? 'bg-black' : 'bg-neutral-200'}`} />
          <p className={`mt-1 text-center text-[11px] ${index === current ? 'font-semibold text-black' : 'text-neutral-400'}`}>{step.label}</p>
        </li>
      ))}
    </ol>
  )
}
