import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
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
import { FareBreakdown } from './FareBreakdown'
import { OtpCard } from './OtpCard'
import { RideStatus } from './RideStatus'
import { api, newIdempotencyKey } from '../../api/client'
import { useInterval } from '../../hooks/useInterval'
import { useLiveUpdates } from '../../hooks/useLiveUpdates'
import { useSession } from '../../context/session'
import { DEFAULT_CENTER, VEHICLE_ICONS, firstName, pricingBadge, rupees, shortPlace, vehicleText } from '../../utils/format'

const PAYMENT_METHODS = [
  ['cash', 'ri-money-rupee-circle-line', 'Cash'],
  ['upi', 'ri-qr-code-line', 'UPI'],
  ['card', 'ri-bank-card-line', 'Card'],
]

/** The rider's app: where to → choose a ride → follow it (chat, OTP, share, SOS) → rate. */
export default function RiderHome() {
  const { config } = useSession()
  const [menuOpen, setMenuOpen] = useState(false)
  const [location, setLocation] = useState(null)
  const [locationOff, setLocationOff] = useState(false)
  const [pickup, setPickup] = useState(null)
  const pickupIsAuto = useRef(true)
  const [drop, setDrop] = useState(null)
  const [searching, setSearching] = useState(null)
  const [savedPlaces, setSavedPlaces] = useState([])
  const [nearbyCabs, setNearbyCabs] = useState([])
  const [estimate, setEstimate] = useState(null)
  const [vehicleType, setVehicleType] = useState('car')
  const [paymentMethod, setPaymentMethod] = useState('cash')
  const [showBreakdown, setShowBreakdown] = useState(false)
  const [ride, setRide] = useState(null)
  const [rideLoaded, setRideLoaded] = useState(false)
  const [rateRide, setRateRide] = useState(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const [chatOpen, setChatOpen] = useState(false)
  const [unread, setUnread] = useState(false)
  const [cancelOpen, setCancelOpen] = useState(false)
  const [sosOpen, setSosOpen] = useState(false)
  const [notice, setNotice] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const lastRideId = useRef(null)
  const bookingKey = useRef(null)

  // ---- The current ride, kept fresh by live updates ----

  const loadRide = useCallback(async () => {
    try {
      const { ride: current } = await api('/rides/active')
      setRide(current)
      setRideLoaded(true)
      if (current) {
        lastRideId.current = current.id
        return
      }
      // The ride just ended: show the fare and rating if it completed and isn't rated yet.
      if (lastRideId.current) {
        const { ride: finished } = await api(`/rides/${lastRideId.current}`)
        lastRideId.current = null
        if (finished.status === 'completed' && !finished.myRating) setRateRide(finished)
        if (finished.status === 'cancelled' && finished.cancelledBy === 'system') setNotice('No driver was available nearby. Please try again in a few minutes.')
        else if (finished.status === 'cancelled' && finished.cancelledBy !== 'rider') setNotice('Your ride was cancelled.')
      }
    } catch (err) {
      setError(err.message)
    }
  }, [])

  useEffect(() => {
    loadRide()
    api('/me/places')
      .then((data) => setSavedPlaces(data.places))
      .catch(() => {})
  }, [loadRide])

  useLiveUpdates(() => {
    loadRide()
    setRefreshKey((key) => key + 1)
  })

  // ---- Where the rider is ----

  const lastLookup = useRef(null)
  async function handleLocate(point) {
    setLocation(point)
    setLocationOff(false)
    if (!pickupIsAuto.current) return
    // GPS updates often; only look the address up again after moving about 50 m.
    const last = lastLookup.current
    if (last && Math.abs(last.lat - point.lat) < 0.0005 && Math.abs(last.lng - point.lng) < 0.0005) return
    lastLookup.current = point
    try {
      const { place } = await api(`/places/reverse?lat=${point.lat}&lng=${point.lng}`)
      if (pickupIsAuto.current) setPickup({ name: place.name, lat: point.lat, lng: point.lng })
    } catch {
      if (pickupIsAuto.current) setPickup({ name: 'Current location', ...point })
    }
  }

  // Online cabs near the pickup (or the rider), while not on a ride.
  const cabsCentre = pickup || location
  useInterval(
    () => {
      if (!cabsCentre) return
      api(`/places/nearby-drivers?lat=${cabsCentre.lat}&lng=${cabsCentre.lng}`)
        .then((data) => setNearbyCabs(data.drivers))
        .catch(() => {})
    },
    15000,
    Boolean(cabsCentre) && !ride,
  )

  // ---- Quote ----

  useEffect(() => {
    if (!pickup || !drop || ride) {
      setEstimate(null)
      return
    }
    let cancelled = false
    setBusy(true)
    setError(null)
    bookingKey.current = newIdempotencyKey()
    api('/rides/estimate', { method: 'POST', body: { pickup, drop } })
      .then((data) => {
        if (!cancelled) setEstimate(data)
      })
      .catch((err) => {
        if (!cancelled) setError(err.message)
      })
      .finally(() => {
        if (!cancelled) setBusy(false)
      })
    return () => {
      cancelled = true
    }
  }, [pickup, drop, ride])

  async function book() {
    setBusy(true)
    setError(null)
    try {
      const { ride: booked } = await api('/rides', {
        method: 'POST',
        // The quote id books at exactly the price shown, even if traffic changes the route meanwhile.
        body: { pickup, drop, vehicleType, paymentMethod, quoteId: estimate?.quoteId },
        idempotencyKey: bookingKey.current,
      })
      lastRideId.current = booked.id
      setNotice(null)
      setRide(booked)
      setEstimate(null)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  // ---- During the ride ----

  async function rideAction(path, body) {
    setBusy(true)
    setError(null)
    try {
      const data = await api(`/rides/${ride.id}/${path}`, { method: 'POST', body })
      if (data.ride !== undefined) setRide(data.ride)
      return data
    } catch (err) {
      setError(err.message)
      return null
    } finally {
      setBusy(false)
    }
  }

  async function cancel(reason) {
    const result = await rideAction('cancel', { reason })
    setCancelOpen(false)
    if (result) {
      lastRideId.current = null
      setRide(null)
      setDrop(null)
      setNotice(result.ride?.cancellationFee ? `Ride cancelled. A ${rupees(result.ride.cancellationFee)} fee applies.` : 'Ride cancelled.')
    }
  }

  async function share() {
    const result = await rideAction('share')
    if (!result) return
    const text = `Follow my RideShare trip live: ${result.url}`
    try {
      if (navigator.share) await navigator.share({ title: 'My RideShare trip', text, url: result.url })
      else {
        await navigator.clipboard.writeText(result.url)
        setNotice('Trip link copied. Send it to family or friends.')
      }
    } catch {
      setNotice(result.url)
    }
  }

  async function pay() {
    setBusy(true)
    try {
      const { checkoutUrl } = await api(`/rides/${rateRide.id}/payments/checkout`, {
        method: 'POST',
        body: { method: rateRide.paymentMethod, returnUrl: `${window.location.origin}/home` },
        idempotencyKey: newIdempotencyKey(),
      })
      window.location.assign(checkoutUrl)
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  // ---- Map ----

  const markers = useMemo(() => {
    const list = []
    const stops = ride || (pickup && { pickup, drop })
    if (stops?.pickup) list.push({ id: 'pickup', kind: 'pickup', title: 'Pickup', ...stops.pickup })
    if (stops?.drop) list.push({ id: 'drop', kind: 'drop', title: 'Drop', ...stops.drop })
    if (ride?.driver?.location) list.push({ id: 'driver', kind: 'driver', title: ride.driver.name, ...ride.driver.location })
    if (!ride) nearbyCabs.forEach((cab) => list.push({ id: cab.id, kind: 'cab', title: cab.vehicleType, lat: cab.lat, lng: cab.lng }))
    return list
  }, [ride, pickup, drop, nearbyCabs])

  const route = ride?.route || estimate?.route.geometry || null
  const fit = useMemo(() => {
    if (ride?.driver?.location && (ride.status === 'accepted' || ride.status === 'arrived')) return [ride.driver.location, ride.pickup]
    if (ride) return [ride.pickup, ride.drop]
    if (pickup && drop) return [pickup, drop]
    // Choosing a pickup (or the first GPS fix) moves the map there.
    if (pickup) return [pickup]
    return null
  }, [ride, pickup, drop])

  // ---- Screens ----

  const current = config?.pricing?.current
  const selected = estimate?.options.find((option) => option.type === vehicleType)
  const chatOpenable = ride && ['accepted', 'arrived', 'in_progress'].includes(ride.status)

  return (
    <div className="relative h-full">
      <MapView
        markers={markers}
        route={route}
        fit={fit}
        onLocate={handleLocate}
        onLocateError={() => {
          setLocationOff(true)
          if (!location) setLocation(DEFAULT_CENTER)
        }}
      />
      <TopBar onMenu={() => setMenuOpen(true)} />
      <Menu open={menuOpen} onClose={() => setMenuOpen(false)} />

      {rateRide ? (
        <div>
          {rateRide.paymentMethod !== 'cash' && rateRide.paymentStatus !== 'paid' && (
            <div className="card absolute inset-x-4 top-20 z-30 animate-fade-up p-4 shadow-float">
              <p className="font-semibold">Pay <span className="num">{rupees(rateRide.fare)}</span> by {rateRide.paymentMethod.toUpperCase()}</p>
              <button className="btn-primary mt-2 w-full" disabled={busy} onClick={pay}>
                Pay now
              </button>
            </div>
          )}
          <RateRide
            ride={rateRide}
            onDone={() => {
              setRateRide(null)
              setDrop(null)
            }}
          />
        </div>
      ) : ride ? (
        <div className="sheet">
          <RideProgress status={ride.status} />
          <RideStatus ride={ride} />

          {ride.driver && (
            <div className="card mt-4 flex items-center gap-3 p-3">
              <Avatar name={ride.driver.name} />
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{ride.driver.name}</p>
                <p className="truncate text-sm text-neutral-500">{vehicleText(ride.driver.vehicle)}</p>
                <RatingText rating={ride.driver.rating} />
              </div>
              <p className="num rounded-lg border border-amber-300 bg-amber-100 px-2 py-1 text-xs font-semibold uppercase tracking-wider text-amber-900">{ride.driver.vehicle.plate}</p>
            </div>
          )}

          {ride.status === 'arrived' && <OtpCard ride={ride} busy={busy} onNewCode={() => rideAction('otp')} />}

          {ride.status !== 'requested' && (
            <div className="mt-4 grid grid-cols-3 gap-2">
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
              <button className="btn-secondary flex-col gap-0.5 !rounded-2xl py-2.5 text-xs" onClick={share} disabled={busy}>
                <i className="ri-share-forward-line text-xl text-brand-600" />
                Share trip
              </button>
              <button className="btn-secondary flex-col gap-0.5 !rounded-2xl py-2.5 text-xs !text-red-600" onClick={() => setSosOpen(true)}>
                <i className="ri-alarm-warning-line text-xl" />
                SOS
              </button>
            </div>
          )}

          <div className="mt-4 rounded-2xl border border-neutral-200 bg-neutral-50 p-3.5 text-sm">
            <div className="relative space-y-3 pl-6">
              <span className="absolute bottom-2 left-[7px] top-2 w-px bg-neutral-300" />
              <p className="relative">
                <span className="absolute -left-6 top-1 h-3.5 w-3.5 rounded-full border-[3px] border-emerald-500 bg-white" />
                {shortPlace(ride.pickup.name)}
              </p>
              <p className="relative">
                <span className="absolute -left-6 top-1 h-3.5 w-3.5 rounded-sm bg-ink" />
                {shortPlace(ride.drop.name)}
              </p>
            </div>
            <p className="mt-3 flex items-center justify-between border-t border-neutral-200 pt-3">
              <span className="flex items-center gap-2">
                <span className="num text-base font-semibold">{rupees(ride.fare)}</span>
                <span className="eyebrow">{ride.paymentMethod === 'cash' ? 'Cash' : ride.paymentMethod}</span>
              </span>
              {pricingBadge(ride.pricing) && <span className="chip !border-amber-200 !bg-amber-50 text-amber-800 hover:!bg-amber-50">{pricingBadge(ride.pricing)}</span>}
            </p>
          </div>

          {notice && <p className="mt-3 break-all rounded-xl bg-brand-50 px-3 py-2.5 text-sm text-brand-800">{notice}</p>}
          <ErrorText error={error} />
          {['requested', 'accepted', 'arrived'].includes(ride.status) && (
            <button className="mt-3 w-full rounded-xl py-2.5 text-sm font-medium text-red-600 transition hover:bg-red-50" onClick={() => setCancelOpen(true)}>
              Cancel ride
            </button>
          )}
        </div>
      ) : estimate ? (
        <div className="sheet">
          <div className="mb-3 flex items-center gap-2">
            <button aria-label="Back" className="flex h-9 w-9 items-center justify-center rounded-full border border-neutral-200 transition hover:bg-neutral-100" onClick={() => setDrop(null)}>
              <i className="ri-arrow-left-line text-xl" />
            </button>
            <h2 className="flex-1 text-xl font-semibold tracking-tight">Choose a ride</h2>
            {pricingBadge(estimate.pricing) && <span className="chip !border-amber-200 !bg-amber-50 text-amber-800 hover:!bg-amber-50">{pricingBadge(estimate.pricing)}</span>}
          </div>
          <p className="mb-4 flex items-center gap-2 text-sm text-neutral-500">
            <span className="eyebrow rounded-md bg-neutral-100 px-1.5 py-0.5 !text-neutral-600">
              <span className="num">{estimate.route.distanceKm}</span> km
            </span>
            <span className="truncate">
              {shortPlace(estimate.pickup.name)} → {shortPlace(estimate.drop.name)}
            </span>
          </p>
          <div className="space-y-2">
            {estimate.options.map((option) => (
              <button
                key={option.type}
                onClick={() => setVehicleType(option.type)}
                aria-pressed={vehicleType === option.type}
                className={`flex w-full items-center gap-3 rounded-2xl border p-3 text-left transition ${
                  vehicleType === option.type ? 'border-brand-600 bg-brand-50 ring-4 ring-brand-100' : 'border-neutral-200 bg-white hover:border-neutral-300'
                }`}
              >
                <span
                  className={`flex h-12 w-12 items-center justify-center rounded-xl text-2xl transition ${
                    vehicleType === option.type ? 'bg-brand-600 text-white' : 'bg-neutral-100 text-ink'
                  }`}
                >
                  <i className={VEHICLE_ICONS[option.type]} />
                </span>
                <span className="flex-1">
                  <span className="flex items-center gap-2 font-semibold">
                    {option.label}
                    <span className="num flex items-center gap-0.5 text-xs font-normal text-neutral-500">
                      <i className="ri-user-3-fill" />
                      {option.seats}
                    </span>
                  </span>
                  <span className="num block text-[13px] text-neutral-500">{option.durationMin} min trip</span>
                </span>
                <span className="num text-lg font-semibold">{rupees(option.fare)}</span>
              </button>
            ))}
          </div>
          {selected && (
            <button className="mt-3 text-sm font-medium text-brand-600 underline decoration-brand-300 underline-offset-4" onClick={() => setShowBreakdown(!showBreakdown)}>
              {showBreakdown ? 'Hide' : 'How is this calculated?'}
            </button>
          )}
          {selected && showBreakdown && <FareBreakdown breakdown={selected.breakdown} />}
          <div className="mt-4 flex gap-2">
            {PAYMENT_METHODS.filter(([value]) => !config?.paymentMethods || config.paymentMethods.includes(value)).map(([value, icon, label]) => (
              <button key={value} aria-pressed={paymentMethod === value} onClick={() => setPaymentMethod(value)} className={`chip flex-1 justify-center py-2.5 ${paymentMethod === value ? '!border-ink !bg-ink text-white hover:!bg-ink' : ''}`}>
                <i className={icon} />
                {label}
              </button>
            ))}
          </div>
          <ErrorText error={error} />
          <button className="btn-primary mt-4 w-full" disabled={busy || !selected} onClick={book}>
            Book {selected?.label} · <span className="num">{rupees(selected?.fare)}</span>
          </button>
        </div>
      ) : (
        <div className="sheet">
          {current && current.segment !== 'normal' && (
            <p className="mb-3 flex items-center rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
              <i className="ri-flashlight-line mr-1" />
              {current.label}: fares are ×{current.multiplier} right now.
            </p>
          )}
          <h2 className="mb-4 text-[26px] font-semibold tracking-tight">Where to?</h2>
          <div className="card relative !shadow-none">
            <div className="absolute bottom-7 left-[23px] top-7 w-px bg-neutral-300" />
            <button className="flex w-full items-center gap-3 px-4 py-3 text-left" onClick={() => setSearching('pickup')}>
              <span className="z-10 h-3.5 w-3.5 rounded-full border-[3px] border-emerald-500 bg-white" />
              <span className={`truncate ${pickup ? '' : 'text-neutral-500'}`}>{pickup ? shortPlace(pickup.name) : locationOff ? 'Set your pickup' : 'Finding your location…'}</span>
            </button>
            <div className="mx-4 border-t border-neutral-100" />
            <button className="flex w-full items-center gap-3 px-4 py-3 text-left" onClick={() => setSearching('drop')}>
              <span className="z-10 h-3.5 w-3.5 rounded-sm bg-ink" />
              <span className="text-neutral-400">Where are you going?</span>
            </button>
          </div>
          {savedPlaces.length > 0 && (
            <div className="mt-3 flex gap-2 overflow-x-auto">
              {savedPlaces.map((place) => (
                <button key={place.id} className="chip shrink-0" onClick={() => setDrop({ name: place.name, lat: place.lat, lng: place.lng })}>
                  <i className={place.label === 'Home' ? 'ri-home-4-line' : place.label === 'Work' ? 'ri-briefcase-4-line' : 'ri-bookmark-line'} />
                  {place.label}
                </button>
              ))}
            </div>
          )}
          <p className="mt-4 flex items-center gap-2 text-sm text-neutral-500">
            <span className={`live-dot ${nearbyCabs.length ? '' : '!bg-neutral-300 after:hidden'}`} />
            {nearbyCabs.length ? `${nearbyCabs.length} cab${nearbyCabs.length > 1 ? 's' : ''} nearby` : 'No cabs online nearby right now'}
            {locationOff && ' · location is off'}
          </p>
          {notice && <p className="mt-3 rounded-xl bg-brand-50 px-3 py-2.5 text-sm text-brand-800">{notice}</p>}
          {busy && <p className="mt-2 text-sm text-neutral-500">Getting prices…</p>}
          <ErrorText error={error} />
          {!rideLoaded && <p className="mt-2 text-sm text-neutral-500">Loading…</p>}
          <Link to="/places" className="mt-4 inline-block text-sm font-medium text-brand-600 underline decoration-brand-300 underline-offset-4">
            Manage saved places
          </Link>
        </div>
      )}

      {searching && (
        <PlaceSearch
          title={searching === 'pickup' ? 'Pickup location' : 'Where to?'}
          near={location || pickup}
          savedPlaces={savedPlaces}
          onClose={() => setSearching(null)}
          extraOptions={
            searching === 'pickup' && location ? (
              <button
                className="flex w-full items-center gap-3 rounded-2xl px-2 py-3 text-left transition hover:bg-neutral-50"
                onClick={() => {
                  pickupIsAuto.current = true
                  lastLookup.current = null
                  setSearching(null)
                  handleLocate(location)
                }}
              >
                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-brand-50 text-brand-600">
                  <i className="ri-crosshair-2-line" />
                </span>
                <span className="font-medium">Use my current location</span>
              </button>
            ) : null
          }
          onSelect={(place) => {
            if (searching === 'pickup') {
              pickupIsAuto.current = false
              setPickup(place)
            } else setDrop(place)
            setNotice(null)
            setSearching(null)
          }}
        />
      )}

      {chatOpen && ride && (
        <Chat
          rideId={ride.id}
          role="rider"
          otherName={firstName(ride.driver?.name)}
          canSend={chatOpenable}
          refreshKey={refreshKey}
          onClose={() => setChatOpen(false)}
        />
      )}
      {!chatOpen && chatOpenable && <UnreadWatcher rideId={ride.id} refreshKey={refreshKey} onUnread={() => setUnread(true)} />}
      {cancelOpen && ride && (
        <CancelDialog role="rider" fee={ride.status === 'arrived' ? config?.cancellationFee : 0} busy={busy} onClose={() => setCancelOpen(false)} onConfirm={cancel} />
      )}
      {sosOpen && ride && <SosDialog alerted={Boolean(ride.sosAt)} onClose={() => setSosOpen(false)} onAlert={() => rideAction('sos')} />}
    </div>
  )
}
