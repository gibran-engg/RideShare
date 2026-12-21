/** "4.8 ★ (12)" or "New" when nobody has rated them yet. */
export function RatingText({ rating, dark = false }) {
  const muted = dark ? 'text-neutral-300' : 'text-neutral-500'
  if (!rating || !rating.count) return <span className={`text-sm ${muted}`}>New</span>
  return (
    <span className="num inline-flex items-center gap-1 text-sm font-medium">
      <i className="ri-star-fill text-amber-400" />
      {rating.average.toFixed(1)} <span className={`font-normal ${muted}`}>({rating.count})</span>
    </span>
  )
}
