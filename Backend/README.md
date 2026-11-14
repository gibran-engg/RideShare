# RideShare backend

The server side of RideShare: a **Node.js JSON API**, a **WebSocket** for live updates, a **server-rendered admin website**, and a **local dev sign-in**. The React web app that uses it is in [`../frontend`](../frontend); the project overview and quick start are in the [root README](../README.md).

Why things are built the way they are: see **[docs/decision.md](docs/decision.md)**. To run a live demo: see **[docs/DEMO.md](docs/DEMO.md)**.

| Part | Folder | What it is |
|---|---|---|
| **API** | `src/api/` | Node + Express 5 JSON API (`/api/v1`, with an `/api` alias) that accepts **Auth0 JWT access tokens**, plus WebSocket live updates on `/ws` and generated API docs on `/docs` |
| **Admin app** | `src/admin/` | Node + EJS website: verify drivers, monitor rides, manage users, refunds, SMS and audit logs |
| **Dev sign-in** | `src/mock-oauth/` | Local stand-in for Auth0 (same JWTs and roles) for development and tests; off in production and once Auth0 is configured |
| **Business logic** | `src/services/`, `src/lib/`, `src/db/` | SQLite database, rides, fares, drivers, OTP, JWT checks, OAuth |

## Actors

- Rider
- Driver
- Admin

## External systems

- **Maps**: **Ola Maps** for place search, addresses and routes when `OLA_MAPS_API_KEY` is set. Without it, everything falls back to OpenStreetMap: **Nominatim** for search and **OSRM** for routes. All calls go through the API.
- **Identity (IAM)**: **Auth0**. Users, passwords and the roles `admin`, `rider`, `driver` live in Auth0; the web app signs in with OAuth 2.0 + PKCE and the API checks the JWTs. Setup: **[docs/auth0-setup.md](docs/auth0-setup.md)**. Dev sign-in stands in for it locally. Google sign-in is an optional Auth0 social connection; there is no Apple sign-in.
- **Payments**: card and UPI use a test-mode mock gateway (signed webhooks, refunds). There is no real payment provider yet.
- **SMS**: console provider. Messages are logged and visible in the admin app.

## Architecture

The system context diagram is in `docs/architecture/`.

```
 Web app ──JWT over HTTP/WS──► src/api (API :3000) ──► src/services ──► SQLite (data/rideshare.db)
    │                              │   ├─ verifies JWTs with Auth0's public keys (JWKS)
    │ sign-in: OAuth 2.0 + PKCE    │   ├─ Ola Maps, or OSM: Nominatim (search), OSRM (routes)
    └──► Auth0 (or Dev sign-in) ◄──┘   ├─ payments (test-mode mock gateway)
                                       └─ SMS (console)
 Browser ──► src/admin (:3002) ──► src/services    (admin signs in with Auth0 and needs the admin role)
```

## Run it

You need **Node.js 22.18+** (24 recommended; the backend is TypeScript that Node runs directly).

```bash
npm install
npm run seed      # demo accounts + a few past rides (optional)
npm run dev       # API :3000, Admin :3002, Dev sign-in :4000 (until Auth0 is configured)
```

Then start the web app from `../frontend` (`npm install`, `npm run dev`) and open http://localhost:5173.

Sign-in uses **Auth0** once `AUTH0_*` is set in `.env` ([docs/auth0-setup.md](docs/auth0-setup.md)). Until then, **Dev sign-in** shows these accounts:

| Account | Role | Use it to |
|---|---|---|
| `rider@example.test` | rider | Book rides |
| `driver@example.test` | driver | Accept rides (approved car driver) |
| `pending.driver@example.test` | driver | Show a driver waiting for approval |
| `newrider@example.test` / `newdriver@example.test` | rider / driver | Go through onboarding from scratch |
| `admin@example.test` | admin | Admin app at http://localhost:3002 |

In development, SMS codes are printed in the terminal and also shown on the verify screen.

> Dev sign-in lets anyone sign in as any test account, and `npm start` runs the same dev launcher as `npm run dev`. Use this setup on your own machine only.

### Troubleshooting

- **"Can't reach the RideShare API"** in the browser: `npm run dev` isn't running.
- **Port already in use**: another copy is still running. Close old terminals.
- **npm cache errors**: `.npmrc` points the npm cache at `D:\.npm-cache`. Create the folder, or remove the line on a machine without a D: drive.
- **A stale ride or driver from an earlier run**: stop the servers and run `npm run db:reset`.

## Sign-in: Auth0, OAuth 2.0 + PKCE, JWT

```
Web app ── Authorization Code + PKCE ──► Auth0 login page (Google, or email + password)
Auth0 ──► /auth?code=… ──► Web app ── code + PKCE verifier ──► Auth0 /oauth/token
Web app ◄── access token (RS256 JWT for the RideShare API) + refresh token
Web app ── Authorization: Bearer <JWT> ──► API: signature (Auth0 JWKS), iss, aud, exp checked; roles read
```

- The API never sees a password: it only verifies the JWT on each request (`src/services/auth/jwt.ts`) and finds the local account by the token's `sub` (`src/services/auth/service.ts`). The first request of a new user reads their email and name from Auth0's `/userinfo` once.
- **Roles** come from the `https://rideshare.app/roles` claim, added by an Auth0 Post-Login Action. `admin` opens the admin website. `rider` / `driver` set the account type, so onboarding skips that choice; users without a role pick one.
- **Sessions**: access tokens expire (24 h in Auth0 by default, 1 h in Dev sign-in), and the web app renews them with a refresh token. JWTs can't be revoked, so suspending a user in the admin app takes effect because every request (and the live-updates socket) checks the account's status.
- The **admin website** signs in server-side (Regular Web Application with a client secret). The signed ID token must contain the `admin` role, and the admin session ends when that ID token expires.

Without `AUTH0_*` in `.env`, **Dev sign-in** (`src/mock-oauth/`) plays Auth0's part with the same flow, JWTs and roles.

## App flow

**Onboarding**: choose ride or drive → name and phone → SMS code. Drivers also add licence and vehicle details, insurance expiry, and upload their licence, RC and insurance certificate, then wait for an admin to approve them. The screen updates by itself when they're approved.

**Rider**:
1. The map opens on your location, which is the default pickup.
2. Search a place (or tap a saved Home/Work place) for the drop.
3. The route is drawn, with fare and ETA for bike, auto and car. Fares depend on the time of day (normal, peak, late night) and are fixed at booking.
4. Book the ride with cash, UPI or card, then watch the driver approach. Chat, share the trip, or use SOS.
5. Share the 4-digit OTP with the driver when they arrive.
6. At the end, rate the driver. For card/UPI, pay on the test-mode checkout page.

**Driver**:
1. Go online. Your position is shared while you're online or on a trip.
2. Requests within 12 km for your vehicle type appear. Accept one. Your rider's phone number is shared only once you've accepted.
3. **Navigate** opens directions. Click **I've arrived at pickup**.
4. Enter the rider's OTP to start the trip, then complete it. Earnings, trips, hours online and rating are shown on the home screen.

Live updates use a WebSocket (`/ws`). The app is told to refresh when its ride changes, the driver moves, a new request arrives, or an admin acts.

## Admin app

Open http://localhost:3002 and sign in with an account that has the `admin` role (`admin@example.test` in Dev sign-in). From there you can:
- review drivers and their documents, and approve them or request changes (the driver gets an SMS)
- see live and past rides, and cancel a ride
- see payments, and refund a card/UPI payment
- suspend users (their requests are refused from then on)
- read the SMS and audit logs

## API

Every route lives under `/api/v1` (an `/api` alias exists for older clients). Open **http://localhost:3000/docs** for the full, generated reference. All routes except health, config, the public trip-share page and the payment webhook need `Authorization: Bearer <Auth0 access token>`.

| Area | Paths |
|---|---|
| System | `GET /health`, `GET /config` |
| Account | `GET /me`, `POST /onboarding/profile`, `/verify`, `/resend`, `/driver` (multipart), `POST /auth/logout` |
| Places | `GET /places/search`, `/places/reverse`, `/places/nearby-drivers`; `GET/POST /me/places` |
| Rides | `POST /rides/estimate`, `POST /rides`, `GET /rides/active`, `GET /rides`, `GET /rides/:id` |
| Trip steps | `POST /rides/:id/accept`, `/arrived`, `/start` `{otp}`, `/complete`, `/cancel` |
| During a ride | `/rides/:id/messages`, `/otp`, `/share`, `/sos`, `/rating`, `/receipt`, `/payment` |
| Driver | `GET /driver/requests`, `/driver/earnings`; `POST /driver/location`, `/driver/online` |
| Payments | `POST /rides/:id/payments/checkout`, `POST /payments/webhook` |
| History | `GET /me/rides`, `/me/trips`, `/me/payments`, `/me/activity` |
| Realtime | `WS /ws`: send `{type:"auth", token}` with the JWT, receive `{type:"refresh"}`. Closed when the token expires (the app reconnects) |

Errors always look like `{ "error": { "code": "…", "message": "…" } }`. Booking and checkout accept an `Idempotency-Key` header.

## Tests

```bash
npm test
npm run check     # type-check, lint, and the tests with an 80% line-coverage gate
```

The tests cover the ride state machine, migrations, payment webhook signatures, idempotent booking, card/UPI checkout, ride and trip history, activity timelines, the admin user page, the OpenAPI document, pricing segments, OTP on arrival, chat, ratings, safety, saved places, and the sign-in → JWT → onboarding with document upload → admin approval → booking → OTP → completion flow, including WebSocket updates and checks that forged, tampered, unsigned and wrong-audience JWTs and strangers viewing rides are rejected. Tests use a temporary database and never call the public map servers.

For the web app, run `npm run lint` and `npm run build` in `../frontend`.

## Project structure

Each feature is split the same way: HTTP in `src/api/features/<feature>/` (router + schemas), business logic and SQL in `src/services/<feature>/` (service + repository), so the admin app reuses the same rules. Files import each other directly by path.

```
src/
├── api/                    HTTP + WebSocket API
│   ├── features/
│   │   ├── auth/           router.ts (logout)
│   │   ├── users/          router.ts (me, onboarding)  schemas.ts
│   │   ├── drivers/        router.ts (driver onboarding, online, location, earnings)  schemas.ts  documents.ts (uploads)
│   │   ├── rides/          router.ts (estimate, book, trip steps, chat, rating, share, SOS, history)  schemas.ts
│   │   ├── places/         router.ts (search, reverse geocoding, nearby drivers)  schemas.ts
│   │   ├── payments/       router.ts (checkout, webhook, history)  schemas.ts  mock-checkout.ts (test-mode pay page)
│   │   ├── activity/       router.ts (timeline)  schemas.ts
│   │   └── system/         router.ts (health, config)
│   ├── core/               Express middleware: route.ts (validation + OpenAPI per route), openapi.ts, auth.ts, idempotency.ts, errors.ts, realtime.ts, schemas.ts
│   ├── app.ts              wiring: /api/v1 (+ /api alias), /docs, checkout page
│   └── main.ts             HTTP server + WebSocket, graceful shutdown
├── admin/                  Admin website (Express + EJS): server.ts, routes.ts, views/
├── services/               business logic and SQL, one folder per feature
│   ├── auth/               jwt.ts (verify Auth0 JWTs)  oidc.ts (admin site OAuth/OIDC flow)  service.ts (find or link the local user)
│   ├── users/              service.ts  repository.ts  otp.ts (phone codes)
│   ├── drivers/            service.ts  repository.ts
│   ├── rides/              service.ts  repository.ts  state.ts (ride state machine)  fare.ts (pricing segments)
│   ├── places/             service.ts  ola.ts (Ola Maps, with an OpenStreetMap fallback)
│   ├── payments/           service.ts  repository.ts  gateway.ts (payment provider interface + test-mode mock)
│   ├── chat/               service.ts  repository.ts
│   ├── ratings/            service.ts  repository.ts
│   ├── saved-places/       service.ts  repository.ts
│   └── activity/           service.ts (timeline from domain events)  repository.ts
├── lib/                    config, errors (codes + AppError), events, types, pagination, idempotency (storage), sms, audit, sessions, CSRF, view helpers
├── db/                     index.ts (connection, transactions, migration runner)  migrations/*.sql
└── mock-oauth/             Dev-only OpenID Connect provider
views/, public/             layout partials, error page, styles and browser script for the server-rendered pages
scripts/                    dev.ts (runs API + admin + dev sign-in), seed.ts, reset.ts, migrate.ts
tests/                      domain, services, features, api-v1 and e2e tests + helpers/
docs/                       decision.md (decision log), DEMO.md, auth0-setup.md, architecture/ (system context diagram)
data/                       local SQLite database and uploads (git-ignored)
```
