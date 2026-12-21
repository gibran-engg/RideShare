/** Top bar: menu button and the RideShare wordmark, floating over the map. */
export function TopBar({ onMenu }) {
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-center gap-2.5 p-4">
      <button
        onClick={onMenu}
        aria-label="Menu"
        className="pointer-events-auto flex h-11 w-11 items-center justify-center rounded-full border border-neutral-200 bg-white text-xl text-ink shadow-float transition active:scale-95"
      >
        <i className="ri-menu-2-line" />
      </button>
      <span className="flex items-center gap-2 rounded-full border border-neutral-200 bg-white/95 py-1.5 pl-1.5 pr-3.5 shadow-float backdrop-blur">
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-ink font-mono text-xs font-bold text-white">R</span>
        <span className="text-[15px] font-semibold tracking-tight">RideShare</span>
      </span>
    </div>
  )
}
