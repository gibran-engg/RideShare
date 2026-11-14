import { Steps } from './Steps'

export function PendingStep({ me }) {
  return (
    <div>
      <Steps current={3} />
      <div className="mt-10 text-center">
        <i className="ri-time-line text-5xl" />
        <h1 className="mt-3 text-2xl font-semibold">We&apos;re checking your documents</h1>
        <p className="mt-2 text-neutral-600">
          This usually takes a few hours. This screen updates by itself, and we&apos;ll text {me.user.phone} when you&apos;re approved.
        </p>
        <div className="mt-6 rounded-2xl bg-neutral-50 p-4 text-left text-sm">
          <p>
            <span className="text-neutral-500">Vehicle:</span> {me.driver?.vehicle.color} {me.driver?.vehicle.make} {me.driver?.vehicle.model} ({me.driver?.vehicle.year})
          </p>
          <p>
            <span className="text-neutral-500">Registration:</span> {me.driver?.vehicle.plate}
          </p>
          <p>
            <span className="text-neutral-500">Licence:</span> {me.driver?.licenseNumber}
          </p>
        </div>
      </div>
    </div>
  )
}
