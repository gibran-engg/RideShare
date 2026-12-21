export function Steps({ current }) {
  const steps = ['About you', 'Phone', 'Vehicle', 'Approval']
  return (
    <ol className="mb-7 flex gap-1.5">
      {steps.map((step, index) => (
        <li key={step} className="flex-1">
          <div className={`h-1 rounded-full transition-colors ${index < current ? 'bg-brand-600' : index === current ? 'bg-gradient-to-r from-brand-600 to-signal-500' : 'bg-neutral-200'}`} />
          <p className={`eyebrow mt-1.5 !text-[10px] ${index === current ? '!text-ink' : ''}`}>{step}</p>
        </li>
      ))}
    </ol>
  )
}
