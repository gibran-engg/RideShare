/** SOS: alerts RideShare support and offers to call 112. */
export function SosDialog({ onAlert, onClose, alerted }) {
  return (
    <div className="absolute inset-0 z-50 flex items-end bg-ink/60 backdrop-blur-[2px]" role="alertdialog" aria-label="Emergency">
      <div className="w-full animate-sheet-in rounded-t-[28px] bg-white p-5 pt-6 shadow-pop">
        <h3 className="mb-2 flex items-center gap-2 text-xl font-semibold tracking-tight text-red-600">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-red-50 text-xl">
            <i className="ri-alarm-warning-fill" />
          </span>
          Emergency help
        </h3>
        <p className="mb-4 text-sm text-neutral-600">
          {alerted ? 'RideShare safety has been alerted with your trip and location.' : 'Alert RideShare safety with your trip details and live location, or call emergency services.'}
        </p>
        <div className="flex flex-col gap-2">
          <a href="tel:112" className="btn-danger">
            <i className="ri-phone-fill" /> Call 112
          </a>
          {!alerted && (
            <button className="btn-primary" onClick={onAlert}>
              Alert RideShare safety
            </button>
          )}
          <button className="btn-secondary" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  )
}
