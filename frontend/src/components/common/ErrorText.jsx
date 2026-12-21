export function ErrorText({ error }) {
  if (!error) return null
  return (
    <p className="mt-3 flex items-start gap-2 rounded-xl border border-red-100 bg-red-50 px-3 py-2.5 text-sm text-red-700" role="alert">
      <i className="ri-error-warning-line mt-0.5 text-base" />
      <span>{error}</span>
    </p>
  )
}
