export function ErrorText({ error }) {
  if (!error) return null
  return (
    <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
      {error}
    </p>
  )
}
