import { useEffect, useRef } from 'react'
import { useInterval } from '../../hooks/useInterval'

// Without GPS (a desktop browser) the demo car drives the trip itself: one hop every few seconds.
const DEMO_HOP_MS = 3000
const DEMO_HOPS = 8

/** The point `fraction` (0 to 1) of the way along a path of { lat, lng } points. */
function pointAlong(path, fraction) {
  const position = fraction * (path.length - 1)
  const index = Math.min(Math.floor(position), path.length - 2)
  const t = position - index
  return { lat: path[index].lat + (path[index + 1].lat - path[index].lat) * t, lng: path[index].lng + (path[index + 1].lng - path[index].lng) * t }
}

/**
 * Demo car (no GPS): drive to the pickup after accepting, then along the route once the trip starts,
 * so the rider's map shows the car moving instead of sitting still. `active` is true while the
 * driver's position is a chosen or fallback demo spot rather than a real GPS fix.
 */
export function useDemoCar({ active, ride, location, setLocation, sendLocation }) {
  const demoTrip = useRef({ key: null, hop: 0, from: null })
  const driving = active && ride && (ride.status === 'accepted' || ride.status === 'in_progress')
  useInterval(
    () => {
      const key = `${ride.id}:${ride.status}`
      if (demoTrip.current.key !== key) demoTrip.current = { key, hop: 0, from: location }
      const trip = demoTrip.current
      const route = ride.route?.length > 1 ? ride.route.map(([lat, lng]) => ({ lat, lng })) : [ride.pickup, ride.drop]
      const path = ride.status === 'accepted' ? [trip.from || ride.pickup, ride.pickup] : route
      const point = pointAlong(path, Math.min(1, trip.hop / DEMO_HOPS))
      trip.hop += 1
      setLocation(point)
      sendLocation(point, true)
    },
    DEMO_HOP_MS,
    Boolean(driving),
  )
  // Arriving puts the demo car at the pickup.
  useEffect(() => {
    if (active && ride?.status === 'arrived') {
      setLocation(ride.pickup)
      sendLocation(ride.pickup, true)
    }
  }, [active, ride?.status, ride?.pickup, sendLocation, setLocation])
}
