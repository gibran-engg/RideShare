import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import MapView from '../../components/map/MapView'
import PlaceSearch from '../../components/map/PlaceSearch'
import Chat, { UnreadWatcher } from '../../components/ride/Chat'
import RateRide from '../../components/ride/RateRide'
import { Avatar } from '../../components/common/Avatar'
import { CancelDialog } from '../../components/ride/CancelDialog'
import { ErrorText } from '../../components/common/ErrorText'
import { Menu } from '../../components/layout/Menu'
import { RatingText } from '../../components/common/RatingText'
import { RideProgress } from '../../components/ride/RideProgress'
import { SosDialog } from '../../components/ride/SosDialog'
import { TopBar } from '../../components/layout/TopBar'
import { api } from '../../api/client'
import { useInterval } from '../../hooks/useInterval'
import { useLiveUpdates } from '../../hooks/useLiveUpdates'
import { useSession } from '../../context/session'
import { useDemoCar } from './useDemoCar'
import { DEFAULT_CENTER, directionsUrl, firstName, pricingBadge, rupees, shortPlace } from '../../utils/format'

// Send the driver's position at most this often (riders follow it on their map).
const LOCATION_EVERY_MS = 8000
// While online, report the position at least this often even when standing still. The server takes
// a driver offline after two quiet minutes, so riders never see a cab that has gone.
const HEARTBEAT_MS = 30000

/** The driver's app: go online → see and accept nearby requests → pickup with OTP → trip → rate. */
export default function DriverHome() {
  const { me, refreshMe } = useSession()
  const [menuOpen, setMenuOpen] = useState(false)
  const [online, setOnline] = useState(Boolean(me.driver?.isOnline))
  const [location, setLocation] = useState(null)
  const [demoLocation, setDemoLocation] = useState(false)
  const [settingLocation, setSettingLocation] = useState(false)
  const [stats, setStats] = useState(null)
  const [requests, setRequests] = useState([])
  const [ride, setRide] = useState(null)
  const [rateRide, setRateRide] = useState(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const [chatOpen, setChatOpen] = useState(false)
  const [unread, setUnread] = useState(false)
  const [cancelOpen, setCancelOpen] = useState(false)
  const [sosOpen, setSosOpen] = useState(false)
  const [otp, setOtp] = useState('')
  const [notice, setNotice] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const lastSent = useRef(0)
  const lastRideId = useRef(null)

  const load = useCallback(async () => {
    try {
      const [{ ride: current }, earnings] = await Promise.all([api('/rides/active'), api('/driver/earnings')])
      setStats(earnings)
      setRide(current)
      if (current) {
        lastRideId.current = current.id
        setRequests([])
        return
      }
      if (lastRideId.current) {
        const { ride: finished } = await api(`/rides/${lastRideId.current}`).catch(() => ({ ride: null }))
        lastRideId.current = null
        if (finished?.status === 'completed' && !finished.myRating) setRateRide(finished)
        else if (finished?.status === 'cancelled') setNotice('The rider cancelled the ride.')
      }
      if (online) setRequests((await api('/driver/requests')).rides)
    } catch (err) {
      setError(err.message)
    }
  }, [online])

  useEffect(() => {
    load()
  }, [load])

  useLiveUpdates(() => {
    load()
    refreshMe().catch(() => {})
    setRefreshKey((key) => key + 1)
  })
  // Hours online keep counting even when nothing else changes.
  useInterval(() => api('/driver/earnings').then(setStats).catch(() => {}), 60000)

  // ---- Location ----

  const sendLocation = useCallback((point, force = false) => {
    if (!force && Date.now() - lastSent.current < LOCATION_EVERY_MS) return
    lastSent.current = Date.now()
    api('/driver/location', { method: 'POST', body: point }).catch(() => {})
  }, [])

  function handleLocate(point) {
    setLocation(point)
    setDemoLocation(false)
    sendLocation(point)
  }

  // A desktop browser often has no location: use the city centre so the demo still works.
  function handleLocateError() {
    if (location) return
    setDemoLocation(true)
    setLocation(DEFAULT_CENTER)
    sendLocation(DEFAULT_CENTER, true)
  }

  // The driver picks where they are, so riders in another part of the city can still be matched.
  function chooseLocation(place) {
    const point = { lat: place.lat, lng: place.lng }
    setSettingLocation(false)
    setDemoLocation(true)
    setLocation(point)
    sendLocation(point, true)
  }

  useDemoCar({ active: demoLocation, ride, location, setLocation, sendLocation })

  useInterval(() => location && sendLocation(location, true), HEARTBEAT_MS, online && Boolean(location))

  // The server took us offline because it stopped hearing our position (closed tab, lost signal).
  const onlineNow = useRef(online)
  onlineNow.current = online
  useEffect(() => {
    if (onlineNow.current && me.driver && !me.driver.isOnline) {
      setOnline(false)
      setRequests([])
      setNotice('You went offline because we lost your location. Go online again when you are ready.')
    }
  }, [me])

  async function toggleOnline() {
    setBusy(true)
    setError(null)
    try {
      if (!online && location) await api('/driver/location', { method: 'POST', body: location })
      const { driver } = await api('/driver/online', { method: 'POST', body: { online: !online } })
      setOnline(driver.isOnline)
      await refreshMe()
      if (!driver.isOnline) setRequests([])
      else setRequests((await api('/driver/requests')).rides)
      setStats(await api('/driver/earnings'))
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  // ---- Trip steps ----

  async function step(rideId, path, body) {
    setBusy(true)
    setError(null)
    try {
      const data = await api(`/rides/${rideId}/${path}`, { method: 'POST', body })
      if (path === 'accept') lastRideId.current = rideId
      setRide(data.ride)
      if (path === 'complete') {
        lastRideId.current = null
        setRateRide(data.ride)
        setRide(null)
        setStats(await api('/driver/earnings'))
      }
      setOtp('')
      return data
    } catch (err) {
      setError(err.message)
      if (err.code === 'RIDE_UNAVAILABLE') load()
      return null
    } finally {
      setBusy(false)
    }
  }

  async function release(reason) {
    const result = await step(ride.id, 'cancel', { reason })
    setCancelOpen(false)
    if (result) {
      lastRideId.current = null
      setRide(null)
      load()
    }
  }

  // ---- Map ----

  const markers = useMemo(() => {
    if (ride) {
      return [
        { id: 'pickup', kind: 'pickup', title: 'Pickup', ...ride.pickup },
        { id: 'drop', kind: 'drop', title: 'Drop', ...ride.drop },
      ]
    }
    return requests.map((request) => ({ id: request.id, kind: 'request', title: `${rupees(request.fare)} · ${shortPlace(request.pickup.name)}`, ...request.pickup }))
  }, [ride, requests])

  const fit = useMemo(() => {
    // The demo car moves every few seconds; zooming to it each time would make the map jump about.
    if (ride && location && !demoLocation && (ride.status === 'accepted' || ride.status === 'arrived')) return [location, ride.pickup]
    if (ride) return [ride.pickup, ride.drop]
    if (requests.length && location) return [location, ...requests.slice(0, 5).map((r) => r.pickup)]
    // With GPS the map's locate control already follows the driver; a chosen demo position needs a nudge.
    return demoLocation && location ? [location] : null
  }, [ride, requests, location, demoLocation])

  const rider = ride?.rider
  const chatOpenable = ride && ['accepted', 'arrived', 'in_progress'].includes(ride.status)

  return (
    <div className="relative h-full">
      <MapView markers={markers} route={ride?.route || null} fit={fit} onLocate={handleLocate} onLocateError={handleLocateError} />
      <TopBar onMenu={() => setMenuOpen(true)} />
      <Menu open={menuOpen} onClose={() => setMenuOpen(false)} />

      {rateRide ? (
        <RateRide ride={rateRide} onDone={() => setRateRide(null)} />
      ) : ride ? (
        <div className="sheet">
          <RideProgress status={ride.status} />
          <div className="flex items-center gap-3">
            <Avatar name={rider?.name} />
            <div className="flex-1">
              <p className="font-semibold">{rider?.name}</p>
              <RatingText rating={rider?.rating} />
            </div>
            <div className="text-right">
              <p className="num text-xl font-semibold">{rupees(ride.fare)}</p>
              <p className="eyebrow">{ride.paymentMethod === 'cash' ? 'Cash' : ride.paymentMethod}</p>
            </div>
          </div>
          {pricingBadge(ride.pricing) && <p className="chip mt-2 !border-amber-200 !bg-amber-50 text-amber-800 hover:!bg-amber-50">{pricingBadge(ride.pricing)}</p>}

          <div className="mt-4 rounded-2xl border border-neutral-200 bg-neutral-50 p-3.5 text-sm">
            <div className="relative space-y-3 pl-6">
              <span className="absolute bottom-2 left-[7px] top-2 w-px bg-neutral-300" />
              <p className="relative">
                <span className="absolute -left-6 top-1 h-3.5 w-3.5 rounded-full border-[3px] border-emerald-500 bg-white" />
                {ride.pickup.name}
              </p>
              <p className="relative">
                <span className="absolute -left-6 top-1 h-3.5 w-3.5 rounded-sm bg-ink" />
                {ride.drop.name}
              </p>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-3 gap-2">
            <a className="btn-secondary flex-col gap-0.5 !rounded-2xl py-2.5 text-xs" href={directionsUrl(ride.status === 'in_progress' ? ride.drop : ride.pickup)} target="_blank" rel="noreferrer">
              <i className="ri-navigation-line text-xl text-brand-600" />
              Navigate
            </a>
            <button
              className="btn-secondary relative flex-col gap-0.5 !rounded-2xl py-2.5 text-xs"
              onClick={() => {
                setChatOpen(true)
                setUnread(false)
              }}
            >
              <i className="ri-chat-3-line text-xl text-brand-600" />
              Chat
              {unread && <span className="absolute right-3 top-2 h-2.5 w-2.5 rounded-full bg-red-600" aria-label="New message" />}
            </button>
            <button className="btn-secondary flex-col gap-0.5 !rounded-2xl py-2.5 text-xs !text-red-600" onClick={() => setSosOpen(true)}>
              <i className="ri-alarm-warning-line text-xl" />
              SOS
            </button>
          </div>

          {ride.status === 'accepted' && (
            <button className="btn-primary mt-4 w-full" disabled={busy} onClick={() => step(ride.id, 'arrived')}>
              I&apos;ve arrived at pickup
            </button>
          )}
          {ride.status === 'arrived' && (
            <form
              className="mt-4"
              onSubmit={(e) => {
                e.preventDefault()
                step(ride.id, 'start', { otp })
              }}
            >
              <label className="label" htmlFor="otp">
                Ask {firstName(rider?.name)} for the 4-digit OTP in their app
              </label>
              <div className="flex gap-2">
                <input
                  id="otp"
                  className="input num text-center text-2xl tracking-[0.5em]"
                  inputMode="numeric"
                  maxLength={4}
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                />
                <button className="btn-success shrink-0" disabled={busy || otp.length !== 4}>
                  Start trip
                </button>
              </div>
              <p className="mt-2 text-xs text-neutral-500">Codes expire after 15 minutes; after 3 wrong tries the rider gets a new one.</p>
            </form>
          )}
          {ride.status === 'in_progress' && (
            <button className="btn-success mt-4 w-full" disabled={busy} onClick={() => step(ride.id, 'complete')}>
              Complete trip at {shortPlace(ride.drop.name)}
            </button>
          )}
          <ErrorText error={error} />
          {['accepted', 'arrived'].includes(ride.status) && (
            <button className="mt-3 w-full rounded-xl py-2.5 text-sm font-medium text-red-600 transition hover:bg-red-50" onClick={() => setCancelOpen(true)}>
              Can&apos;t make it? Release ride
            </button>
          )}
        </div>
      ) : (
        <div className="sheet">
          <div className="grid grid-cols-4 gap-2 text-center">
            <Stat label="Today" value={stats ? rupees(stats.earnings.today.amount) : '–'} highlight />
            <Stat label="Trips" value={stats ? stats.earnings.today.trips : '–'} />
            <Stat label="Hours" value={stats ? stats.hoursOnlineToday : '–'} />
            <Stat label="Rating" value={stats?.rating.count ? `${stats.rating.average.toFixed(1)}★` : 'New'} />
          </div>
          <button className={`mt-4 w-full ${online ? 'btn-secondary' : 'btn-success'}`} disabled={busy} onClick={toggleOnline}>
            <span className={online ? 'live-dot' : 'h-2.5 w-2.5 rounded-full bg-white'} />
            {online ? "You're online · Go offline" : 'Go online'}
          </button>
          {demoLocation && (
            <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              Location is off: riders see you at a demo position.{' '}
              <button className="font-semibold underline underline-offset-2" onClick={() => setSettingLocation(true)}>
                Set my location
              </button>
            </p>
          )}
          {notice && <p className="mt-3 rounded-xl bg-brand-50 px-3 py-2.5 text-sm text-brand-800">{notice}</p>}
          <ErrorText error={error} />

          {online && (
            <div className="mt-5">
              <h3 className="eyebrow mb-2.5">Ride requests near you</h3>
              {!requests.length && <p className="rounded-2xl border border-dashed border-neutral-300 px-4 py-5 text-center text-sm text-neutral-500">No requests right now. New ones appear here and on the map.</p>}
              <div className="space-y-2">
                {requests.map((request) => (
                  <div key={request.id} className="card animate-fade-up p-3.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate font-medium">{shortPlace(request.pickup.name)}</p>
                        <p className="truncate text-sm text-neutral-500">to {shortPlace(request.drop.name)}</p>
                        <p className="num mt-0.5 text-xs text-neutral-500">
                          {request.pickupDistanceKm} km away · {request.distanceKm} km trip · <RatingText rating={request.rider.rating} />
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="num text-xl font-semibold">{rupees(request.fare)}</p>
                        {pricingBadge(request.pricing) && <p className="text-xs font-medium text-amber-700">{pricingBadge(request.pricing)}</p>}
                      </div>
                    </div>
                    <button className="btn-primary mt-3 w-full py-2.5" disabled={busy} onClick={() => step(request.id, 'accept')}>
                      Accept
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {settingLocation && <PlaceSearch title="Where are you now?" near={location} onSelect={chooseLocation} onClose={() => setSettingLocation(false)} />}
      {chatOpen && ride && (
        <Chat rideId={ride.id} role="driver" otherName={firstName(rider?.name)} canSend={chatOpenable} refreshKey={refreshKey} onClose={() => setChatOpen(false)} />
      )}
      {!chatOpen && chatOpenable && <UnreadWatcher rideId={ride.id} refreshKey={refreshKey} onUnread={() => setUnread(true)} />}
      {cancelOpen && ride && <CancelDialog role="driver" fee={0} busy={busy} onClose={() => setCancelOpen(false)} onConfirm={release} />}
      {sosOpen && ride && <SosDialog alerted={Boolean(ride.sosAt)} onClose={() => setSosOpen(false)} onAlert={() => step(ride.id, 'sos')} />}
    </div>
  )
}

function Stat({ label, value, highlight = false }) {
  return (
    <div className={`rounded-2xl border px-1 py-2.5 ${highlight ? 'border-brand-200 bg-brand-50' : 'border-neutral-200 bg-neutral-50'}`}>
      <p className={`num text-[15px] font-semibold ${highlight ? 'text-brand-700' : ''}`}>{value}</p>
      <p className="eyebrow mt-0.5 !text-[9px] !tracking-[0.1em]">{label}</p>
    </div>
  )
}
