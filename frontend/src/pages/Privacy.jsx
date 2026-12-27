import { Link } from 'react-router-dom'

/** A plain privacy policy: what this student project keeps, why, and how to have it removed. */
export default function Privacy() {
  return (
    <div className="h-full overflow-y-auto px-6 pb-12 pt-8">
      <Link to="/" className="text-sm font-medium text-brand-600 underline underline-offset-4">
        ← Back to RideShare
      </Link>
      <h1 className="mb-1 mt-5 text-[28px] font-semibold tracking-tight">Privacy policy</h1>
      <p className="mb-6 text-sm text-neutral-500">RideShare is a student project. Last updated 25 December 2026.</p>
      <div className="space-y-5 leading-relaxed text-neutral-700">
        <section>
          <h2 className="mb-1 text-lg font-semibold text-ink">What we keep</h2>
          <p>
            Your name, email address and phone number; for drivers, the licence, vehicle and insurance details and photos you upload; your rides (pickup,
            drop, fare, ratings); and the messages and alerts you send inside a ride. If you sign in with Google we receive your name, email address and profile
            picture from Google, never your password.
          </p>
        </section>
        <section>
          <h2 className="mb-1 text-lg font-semibold text-ink">Why</h2>
          <p>Only to run the service: to sign you in, match riders with drivers, show a trip to the people on it, and let an administrator verify drivers.</p>
        </section>
        <section>
          <h2 className="mb-1 text-lg font-semibold text-ink">Who sees it</h2>
          <p>
            The other person on a ride sees your name, rating and live location during that ride. Administrators see accounts, rides and driver documents.
            Sign-in and email delivery run through Supabase and Google. We do not sell your data or use it for advertising.
          </p>
        </section>
        <section>
          <h2 className="mb-1 text-lg font-semibold text-ink">Your choices</h2>
          <p>
            To see, correct or delete your data, email the project owner at the address shown on the Google sign-in screen. Deleting an account removes your
            profile; rides you shared with others may be kept without your name.
          </p>
        </section>
        <section>
          <h2 className="mb-1 text-lg font-semibold text-ink">A reminder</h2>
          <p>This is a learning project, not a commercial service. Please don&apos;t use it for real rides or enter documents you can&apos;t afford to share.</p>
        </section>
      </div>
    </div>
  )
}
