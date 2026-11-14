/** Top bar: menu button and the RideShare wordmark, over the map. */
export function TopBar({ onMenu }) {
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-center gap-3 p-4">
      <button
        onClick={onMenu}
        aria-label="Menu"
        className="pointer-events-auto flex h-11 w-11 items-center justify-center rounded-full bg-white text-xl shadow-md"
      >
        <i className="ri-menu-line" />
      </button>
      <span className="rounded-full bg-white/90 px-3 py-1 text-lg font-bold tracking-tight shadow-sm">RideShare</span>
    </div>
  )
}
