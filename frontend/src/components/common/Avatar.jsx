/** A circle with the person's initials (no stock profile photos). */
export function Avatar({ name, size = 'h-11 w-11 text-base' }) {
  const initials =
    (name || '?')
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0])
      .join('')
      .toUpperCase() || '?'
  return (
    <div
      className={`${size} flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-brand-500 to-signal-500 font-semibold text-white ring-2 ring-white`}
    >
      {initials}
    </div>
  )
}
