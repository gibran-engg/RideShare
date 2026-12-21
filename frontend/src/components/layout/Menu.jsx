import { Link } from 'react-router-dom'
import { useSession } from '../../context/session'
import { Avatar } from '../common/Avatar'
import { RatingText } from '../common/RatingText'

function Item({ to, icon, onClick, children }) {
  return (
    <Link to={to} onClick={onClick} className="group flex items-center gap-3 rounded-2xl px-3 py-3 font-medium transition hover:bg-neutral-100">
      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-neutral-100 text-lg text-neutral-700 transition group-hover:bg-white">
        <i className={icon} />
      </span>
      {children}
    </Link>
  )
}

/** Slide-in menu: who you are, history, saved places, sign out. */
export function Menu({ open, onClose }) {
  const { me, signOut } = useSession()
  if (!open || !me) return null
  const isDriver = me.user.role === 'driver'
  return (
    <div className="absolute inset-0 z-50 flex" role="dialog" aria-label="Menu">
      <div className="flex h-full w-4/5 max-w-xs animate-sheet-in flex-col bg-white shadow-2xl">
        <div className="hero-grid p-5 pb-6 text-white">
          <Avatar name={me.user.name} size="h-12 w-12 text-base" />
          <p className="mt-3 text-lg font-semibold tracking-tight">{me.user.name}</p>
          <p className="mt-0.5 flex items-center gap-2 text-sm text-neutral-300">
            <span className="eyebrow !text-brand-200">{me.user.role}</span>
            <RatingText rating={me.rating} dark />
          </p>
        </div>
        <nav className="flex flex-1 flex-col gap-1 p-3">
          <Item to="/home" icon="ri-map-2-line" onClick={onClose}>
            {isDriver ? 'Drive' : 'Book a ride'}
          </Item>
          <Item to="/history" icon="ri-history-line" onClick={onClose}>
            {isDriver ? 'Trips & earnings' : 'Your rides'}
          </Item>
          {!isDriver && (
            <Item to="/places" icon="ri-bookmark-line" onClick={onClose}>
              Saved places
            </Item>
          )}
        </nav>
        <div className="border-t border-neutral-100 p-3">
          <button onClick={signOut} className="flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left font-medium text-red-600 transition hover:bg-red-50">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-red-50 text-lg">
              <i className="ri-logout-box-r-line" />
            </span>
            Sign out
          </button>
        </div>
      </div>
      <button className="flex-1 bg-ink/50 backdrop-blur-[2px]" aria-label="Close menu" onClick={onClose} />
    </div>
  )
}
