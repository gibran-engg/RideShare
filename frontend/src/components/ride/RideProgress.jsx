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
    <ol className="mb-5 flex items-start gap-1.5" aria-label="Ride progress">
      {STEPS.map((step, index) => (
        <li key={step.status} className="flex-1">
          <div className={`h-1 rounded-full transition-colors duration-500 ${index < current ? 'bg-brand-600' : index === current ? 'bg-gradient-to-r from-brand-600 to-signal-500' : 'bg-neutral-200'}`} />
          <p className={`eyebrow mt-1.5 text-center !text-[9px] !tracking-[0.08em] ${index === current ? '!text-ink' : index < current ? '!text-brand-600' : '!text-neutral-400'}`}>
            {step.label}
          </p>
        </li>
      ))}
    </ol>
  )
}
