/** "4.8 ★ (12)" or "New" when nobody has rated them yet. */
export function RatingText({ rating }) {
  if (!rating || !rating.count) return <span className="text-sm text-neutral-500">New</span>
  return (
    <span className="inline-flex items-center gap-0.5 text-sm font-medium">
      <i className="ri-star-fill text-amber-500" />
      {rating.average.toFixed(1)} <span className="font-normal text-neutral-500">({rating.count})</span>
    </span>
  )
}
