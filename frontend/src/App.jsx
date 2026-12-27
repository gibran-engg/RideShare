import { Navigate, Route, Routes } from 'react-router-dom'
import { useSession } from './context/session'
import AdminRedirect from './pages/auth/AdminRedirect'
import AuthCallback from './pages/auth/AuthCallback'
import DriverHome from './pages/driver/DriverHome'
import History from './pages/trips/History'
import Onboarding from './pages/onboarding/Onboarding'
import Receipt from './pages/trips/Receipt'
import RiderHome from './pages/rider/RiderHome'
import SavedPlaces from './pages/rider/SavedPlaces'
import Track from './pages/trips/Track'
import Welcome from './pages/auth/Welcome'
import Privacy from './pages/Privacy'

function Loading() {
  return <div className="flex h-full flex-col items-center justify-center gap-3">
      <span className="h-1.5 w-28 overflow-hidden rounded-full bg-neutral-100">
        <span className="block h-full w-1/3 animate-scan rounded-full bg-gradient-to-r from-brand-500 to-signal-500" />
      </span>
      <span className="eyebrow">Loading</span>
    </div>
}

/** An account whose only Auth0 role is "admin" belongs on the admin website, not in onboarding. */
const isAdminOnly = (me) => Boolean(me?.isAdmin && !me.user.role)

/** Signed in, and finished onboarding (drivers: approved). Otherwise sends you where you need to be. */
function Ready({ children }) {
  const { status, me } = useSession()
  if (status === 'loading') return <Loading />
  if (status === 'signed-out') return <Navigate to="/" replace />
  if (isAdminOnly(me)) return <AdminRedirect />
  if (me.next !== 'ready') return <Navigate to="/onboarding" replace />
  return children
}

function SignedIn({ children }) {
  const { status, me } = useSession()
  if (status === 'loading') return <Loading />
  if (status === 'signed-out') return <Navigate to="/" replace />
  if (isAdminOnly(me)) return <AdminRedirect />
  return children
}

function Start() {
  const { status, me } = useSession()
  if (status === 'loading') return <Loading />
  if (status === 'signed-out') return <Welcome />
  if (isAdminOnly(me)) return <AdminRedirect />
  return <Navigate to={me.next === 'ready' ? '/home' : '/onboarding'} replace />
}

function Home() {
  const { me } = useSession()
  return me.user.role === 'driver' ? <DriverHome /> : <RiderHome />
}

export default function App() {
  return (
    <div className="app-frame">
      <Routes>
        <Route path="/" element={<Start />} />
        <Route path="/auth" element={<AuthCallback />} />
        <Route path="/privacy" element={<Privacy />} />
        <Route path="/track/:token" element={<Track />} />
        <Route
          path="/onboarding"
          element={
            <SignedIn>
              <Onboarding />
            </SignedIn>
          }
        />
        <Route
          path="/home"
          element={
            <Ready>
              <Home />
            </Ready>
          }
        />
        <Route
          path="/history"
          element={
            <Ready>
              <History />
            </Ready>
          }
        />
        <Route
          path="/places"
          element={
            <Ready>
              <SavedPlaces />
            </Ready>
          }
        />
        <Route
          path="/receipt/:id"
          element={
            <Ready>
              <Receipt />
            </Ready>
          }
        />
        {/* Where the test-mode card/UPI checkout sends the rider back to. */}
        <Route path="/trips/:id" element={<Navigate to="/home" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </div>
  )
}
