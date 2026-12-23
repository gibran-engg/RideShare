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

const CAN = {
  rider: ['Book and cancel your own rides', 'See your own history and receipts', 'Not: accept rides or open the admin console'],
  driver: ['Go online and accept rides near you', 'See your own trips and earnings', 'Not: book as a rider or open the admin console'],
  admin: ['Verify drivers and see every ride (admin console)', 'Refund payments, handle SOS alerts']
}

/** What the server verified about this sign-in: who issued it, the roles in the JWT, and what those roles allow. */
function AccessCard({ auth, role }) {
  if (!auth) return null
  const roles = auth.roles.length ? auth.roles : [role]
  const minutes = Math.max(0, Math.round((auth.expiresAt - Date.now()) / 60000))
  return (
    <div className="mx-3 mt-1 rounded-2xl border border-neutral-200 bg-neutral-50 p-3 text-xs text-neutral-600">
      <p className="flex items-center gap-1.5 font-semibold text-ink">
        <i className="ri-shield-keyhole-line text-base text-brand-600" /> Access
      </p>
      <p className="mt-1.5">
        Signed in through {auth.provider === 'auth0' ? 'Auth0' : 'the dev sign-in'}. The API checked a signed JWT on every request.
      </p>
      <p className="mt-2 flex flex-wrap items-center gap-1.5">
        <span>Roles in the token:</span>
        {roles.map((r) => (
          <span key={r} className="rounded-full bg-brand-100 px-2 py-0.5 font-semibold text-brand-700">
            {r}
          </span>
        ))}
      </p>
      <ul className="mt-2 space-y-0.5">
        {(CAN[role] || []).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <p className="mt-2 text-neutral-500">Token expires in {minutes} min (then it is refreshed or you sign in again).</p>
    </div>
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
        <AccessCard auth={me.auth} role={me.user.role} />
        <div className="mt-2 border-t border-neutral-100 p-3">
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
