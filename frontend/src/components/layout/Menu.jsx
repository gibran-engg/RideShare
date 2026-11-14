import { Link } from 'react-router-dom'
import { useSession } from '../../context/session'
import { Avatar } from '../common/Avatar'
import { RatingText } from '../common/RatingText'

/** Slide-in menu: who you are, history, saved places, sign out. */
export function Menu({ open, onClose }) {
  const { me, signOut } = useSession()
  if (!open || !me) return null
  const isDriver = me.user.role === 'driver'
  return (
    <div className="absolute inset-0 z-50 flex" role="dialog" aria-label="Menu">
      <div className="h-full w-4/5 max-w-xs bg-white p-5 shadow-2xl">
        <div className="mb-6 flex items-center gap-3">
          <Avatar name={me.user.name} />
          <div>
            <p className="font-semibold">{me.user.name}</p>
            <p className="text-sm capitalize text-neutral-500">
              {me.user.role} · <RatingText rating={me.rating} />
            </p>
          </div>
        </div>
        <nav className="flex flex-col gap-1">
          <Link to="/home" onClick={onClose} className="rounded-lg px-3 py-3 hover:bg-neutral-100">
            <i className="ri-map-2-line mr-3" />
            {isDriver ? 'Drive' : 'Book a ride'}
          </Link>
          <Link to="/history" onClick={onClose} className="rounded-lg px-3 py-3 hover:bg-neutral-100">
            <i className="ri-history-line mr-3" />
            {isDriver ? 'Trips & earnings' : 'Your rides'}
          </Link>
          {!isDriver && (
            <Link to="/places" onClick={onClose} className="rounded-lg px-3 py-3 hover:bg-neutral-100">
              <i className="ri-bookmark-line mr-3" />
              Saved places
            </Link>
          )}
          <button onClick={signOut} className="rounded-lg px-3 py-3 text-left text-red-600 hover:bg-neutral-100">
            <i className="ri-logout-box-r-line mr-3" />
            Sign out
          </button>
        </nav>
      </div>
      <button className="flex-1 bg-black/40" aria-label="Close menu" onClick={onClose} />
    </div>
  )
}
