/** SOS: alerts RideShare support and offers to call 112. */
export function SosDialog({ onAlert, onClose, alerted }) {
  return (
    <div className="absolute inset-0 z-50 flex items-end bg-black/50" role="alertdialog" aria-label="Emergency">
      <div className="w-full rounded-t-3xl bg-white p-5">
        <h3 className="mb-2 text-xl font-semibold text-red-600">
          <i className="ri-alarm-warning-fill mr-2" />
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
