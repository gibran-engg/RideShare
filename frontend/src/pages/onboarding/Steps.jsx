export function Steps({ current }) {
  const steps = ['About you', 'Phone', 'Vehicle', 'Approval']
  return (
    <ol className="mb-6 flex gap-1">
      {steps.map((step, index) => (
        <li key={step} className="flex-1">
          <div className={`h-1 rounded-full ${index <= current ? 'bg-black' : 'bg-neutral-200'}`} />
          <p className="mt-1 text-[11px] text-neutral-500">{step}</p>
        </li>
      ))}
    </ol>
  )
}
