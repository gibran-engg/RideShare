import { firstName, shortPlace } from '../../utils/format'

export function RideStatus({ ride }) {
  const driver = firstName(ride.driver?.name)
  const lines = {
    requested: ['Finding your driver…', 'Nearby drivers are being offered your ride.'],
    accepted: [`${driver} is on the way`, "You'll get your OTP when they arrive."],
    arrived: [`${driver} has arrived`, 'Share the OTP below to start your trip.'],
    in_progress: [`On the way to ${shortPlace(ride.drop.name)}`, `About ${ride.durationMin} min. Share your trip so someone can follow along.`],
  }
  const [title, subtitle] = lines[ride.status] || [ride.statusLabel, '']
  return (
    <div>
      <h2 className="text-2xl font-semibold tracking-tight">{title}</h2>
      <p className="mt-0.5 text-sm text-neutral-500">{subtitle}</p>
      {ride.status === 'requested' && (
        <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-neutral-100">
          <div className="h-full w-1/3 animate-scan rounded-full bg-gradient-to-r from-brand-500 to-signal-500" />
        </div>
      )}
    </div>
  )
}
