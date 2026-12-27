# RideShare

A ride-hailing app for Indian cities: riders book bikes, autos and cars; drivers get verified and accept rides nearby.

**Live demo: https://rideshare-430x.onrender.com** (click *Try the demo*; all data is fake). It runs on a free plan, so the first load after a quiet spell can take about a minute.

| Part | Folder | What it is |
|---|---|---|
| **Web app** | `frontend/` | React + Vite, phone-width. Rider and driver screens, Ola Maps |
| **API + admin** | `backend/` | TypeScript (Node runs it directly), Express, Postgres, JWTs from Supabase or Auth0, WebSocket live updates. Admin website and a dev sign-in for testing |

Why things are built the way they are: [`docs/decision.md`](docs/decision.md). How it holds up (failure table, load numbers, what to change at what size): [`docs/system-design.md`](docs/system-design.md). Running and rolling it back: [`docs/deploy.md`](docs/deploy.md).

## Features

- **Sign-in with Supabase** (or Auth0): Google, or email + password with an emailed 6-digit code (sign up included). Apple is a placeholder until there is a paid Apple Developer account. Riders and drivers each sign in in their own browser tab.
- **Onboarding**: name and phone with an SMS code. Drivers also give their licence number and expiry, vehicle make, model, year, colour and registration number, and insurance expiry, and upload licence, RC and insurance. An admin approves them before they can go online.
- **Booking**: locate-me fills the pickup; search places (Ola Maps) or tap Home/Work; see the route, fares and ETAs for bike, auto and car, and the online cabs nearby.
- **Pricing segments** (India time, fixed at booking): normal ×1, **peak** 8-11 am and 5-8 pm ×1.5, **late night** 12-5 am ×1.3. Each fare shows its breakdown.
- **Driver**: go online, see requests within 12 km for their vehicle, accept, navigate, "I've arrived", enter OTP, complete. Earnings, trips, hours online and rating today.
- **Chat** between rider and driver from acceptance until the trip ends; numbers are never shared.
- **No stuck rides**: a request nobody takes within 5 minutes is cancelled so the rider can retry; a driver whose app goes quiet for 2 minutes is taken offline and any ride they had accepted goes back to the queue.
- **OTP on time**: created when the driver arrives, valid 15 minutes, a new code after 3 wrong tries, and the rider can request a fresh one.
- **Ratings** both ways after the trip (stars, tags, comment); averages shown on cards.
- **Safety**: SOS (alerts support, offers to call 112), and a share-trip link anyone can follow live.
- **Extras**: cancellation reasons (₹30 fee once the driver has arrived), saved places, receipts, ride history, card/UPI test checkout.

## Run it

Needs **Node.js 24** (`.nvmrc` is included; the backend is TypeScript that Node runs directly).

Terminal 1, the API (port 3000), admin site (3002) and dev sign-in (4000):

```bash
cd backend
npm install
npm run seed
npm run dev
```

Terminal 2, the web app:

```bash
cd frontend
npm install
npm run dev
```

Open **http://localhost:5173** (exactly this address: it's the registered sign-in redirect). Without Auth0 settings, the sign-in buttons open the **dev sign-in**, where you pick a test account:

| Account | Use it to |
|---|---|
| `rider@example.test` | Book rides (has past rides, Home and Work saved) |
| `driver@example.test` | Drive (approved car driver near Ghatkopar) |
| `newdriver@example.test` / `newrider@example.test` | Go through onboarding from scratch |
| `admin@example.test` | Admin site at http://localhost:3002: approve drivers, see rides, chats, ratings, SOS |

Use one browser tab for the rider and another for the driver. If the browser can't share your location, the driver uses a demo position in Mumbai and the rider sets the pickup by search.

### Keys (`.env` files)

- `backend/.env`: `OLA_MAPS_API_KEY` (from Krutrim **Maps Credentials**), and `AUTH0_DOMAIN`, `AUTH0_AUDIENCE`, `AUTH0_APP_CLIENT_ID` (+ admin client) for real Auth0 sign-in. See `backend/.env.example` and [`docs/auth0-setup.md`](docs/auth0-setup.md). To sign in with Supabase instead (our own login screens, Google, emailed codes), follow [`docs/supabase-setup.md`](docs/supabase-setup.md) and set `AUTH_PROVIDER=supabase`. In your Auth0 application, add `http://localhost:5173/auth` to **Allowed Callback URLs** and `http://localhost:5173` to **Allowed Web Origins**, and enable the Google connection.
- `frontend/.env`: `VITE_OLA_MAPS_API_KEY` for the map tiles. Without Ola, search, routes and tiles fall back to OpenStreetMap.

## Deploy

One container serves everything (web app, API, admin site and, in demo mode, test sign-in) behind one address. There's a [`Dockerfile`](Dockerfile) and a Render blueprint ([`render.yaml`](render.yaml)); the step-by-step guide is [`docs/deploy.md`](docs/deploy.md). To try the single-server mode locally:

```bash
cd frontend && npm ci && npm run build
cd ../backend && npm ci
PUBLIC_URL=http://localhost:3000 DEMO_MODE=true npm start
```

Then open http://localhost:3000 (admin console at `/admin`).

## Security and known limits

Built in: Supabase or Auth0 sign-in with PKCE, RS256/ES256 JWTs checked against the issuer and audience, role checks on every route, CSRF protection on the admin site, signed payment webhooks, upload content checks, per-route rate limits, a CSP and other security headers on the web app, and a dependency audit in CI.

Not production-ready yet, on purpose, and worth knowing:

- **Payments:** card and UPI use a test-mode provider, so a real deployment accepts cash only. A real gateway (Razorpay) is the next step.
- **SMS:** phone codes are logged, not sent, until an SMS provider (Twilio, MSG91) is added. In a real deployment the codes are hidden from the logs and the database.
- **Storage:** data lives in Postgres (Supabase, via `DATABASE_URL`; without it the app runs PGlite, a Postgres inside the process, for development and the fake-data demo). Uploads are on local disk, so run one instance and use a persistent disk for them. Render's free tier wipes the disk (uploads and the PGlite demo data) on every deploy. Documents and phone numbers are not encrypted at rest and there is no data-deletion flow yet.
- **Demo mode** lets anyone sign in as anyone (admin included). It refuses to start on a database that has non-`@example.test` accounts.

## Checks

```bash
cd backend
npm run check
```

This type-checks, lints and runs the tests with an 80% coverage gate. In `frontend/`, run `npm run lint` and `npm run build`.

**Browser tests** (Playwright) drive the real built app as one server: a rider and a driver in two browsers complete a whole trip with the OTP, a new rider verifies a phone, and an admin signs in. Build the web app first, then:

```bash
cd e2e
npm install
npm test
```

Locally it uses your installed Chrome; set `CI=1` to use Playwright's own Chromium (`npx playwright install chromium`).

To run a live demo, follow [`docs/demo.md`](docs/demo.md).
