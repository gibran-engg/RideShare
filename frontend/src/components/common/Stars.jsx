export function Stars({ value, onChange, size = 'text-3xl' }) {
  return (
    <div className="flex justify-center gap-1" role="radiogroup" aria-label="Rating">
      {[1, 2, 3, 4, 5].map((star) => (
        <button
          key={star}
          type="button"
          role="radio"
          aria-checked={value === star}
          aria-label={`${star} star${star > 1 ? 's' : ''}`}
          onClick={() => onChange?.(star)}
          className={`${size} transition active:scale-90 ${star <= value ? 'text-amber-400' : 'text-neutral-200'}`}
        >
          <i className="ri-star-fill" />
        </button>
      ))}
    </div>
  )
}
