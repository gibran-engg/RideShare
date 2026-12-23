# Decision log

Every product and technical decision for RideShare, newest at the bottom of each section.
Decisions about the earlier Expo mobile app, its Android build and Apple sign-in were removed from this log when RideShare moved to a React web app (they stay in git history). The numbering is unchanged, so some numbers are missing.
**Who** shows whether a decision was made by the project owner (you) or proposed by Claude and accepted.

---

## Round 1: first version (web apps)

| # | Decision | Who | Why |
|---|---|---|---|
| 1 | Build two apps: a **User app** (riders + drivers) and an **Admin app** | Owner | Riders and drivers share one sign-in; admin work is separate. |
| 2 | Sign-in with **OAuth 2.0 / OpenID Connect**, Authorization Code flow + PKCE, `state` and `nonce` | Claude | Current best practice for apps signing in through Google or another identity provider. |
| 3 | **Google** as the first identity provider, plus a local **dev sign-in** provider for testing | Owner | Real accounts in production, no credentials needed to develop. |
| 4 | Delete the uncommitted React/Vite `frontend/` | Owner | Replaced by the new apps. |
| 5 | **SQLite** via Node's built-in `node:sqlite` | Claude | No database server or native build to install. |
| 6 | Mock Map API, SMS and payment services behind small interfaces | Claude | Lets the whole flow run locally; real providers can be swapped in. |
| 7 | Admin access is an email **allowlist** (`ADMIN_EMAILS`), re-checked on every request. **Replaced by decision 84** | Claude | Simple, and removing an email revokes access immediately. |

## Round 2: simplify and a real map

The owner found round 1 over-complicated and asked for a monochrome map interface, a real map API and one app for riders and drivers.

| # | Decision | Who | Why |
|---|---|---|---|
| 10 | Backend becomes a **JSON API** with bearer tokens and **WebSocket** live updates | Claude | What a separate client app needs; replaces cookies, CSRF and page reloads. |
| 11 | **OpenStreetMap** for the map, search and routing | Owner | Free, no API key. |
| 12 | **Dark monochrome** map style (CARTO "Dark Matter" tiles, white route and markers) | Owner | Requested look. |
| 13 | Place search via **Nominatim**, routes/distance/ETA via **OSRM**, both called **through the backend** | Claude | Keeps the free services' usage policy (one User-Agent, caching) in one place and makes them swappable. Falls back to a straight-line estimate if OSRM is down. |
| 15 | **Payments removed**; a trip ends by showing the fare | Owner | Scope cut. |
| 16 | **Keep** the Admin web app, driver document checks and phone OTP | Owner | Not chosen for removal. |
| 21 | Keep all installs/caches on **D:** (`.npmrc` sets the npm cache to `D:\.npm-cache`) | Owner (constraint) | C: drive is nearly full. |
| 22 | Dev servers bind to the PC's **Wi-Fi IP** (auto-detected, override with `DEV_HOST`) | Claude | The phone must reach the API and dev sign-in over the local network. |
| 23 | App tokens are random 256-bit values stored only as SHA-256 hashes, 30-day expiry, revoked on logout | Claude | Revocable and safe if the database leaks; simpler than JWTs. |
| 24 | Driver location comes from the **phone's GPS** (no fixed list of places) | Claude | Needed for a real map; matching still uses a 12 km radius. |
| 25 | Riders pick pickup/drop by **search or by dragging a pin** on the map | Claude | Standard ride-hailing interaction. |
| 26 | The `.env` file stays out of git, and the dev database can be reset (`data/`) | Claude | Payment columns were removed, so the old dev database is recreated. |
| 27 | ETAs from OSRM are multiplied by a **city traffic factor (1.8, `GEO_TRAFFIC_FACTOR`)** | Claude | OSRM assumes empty roads (it said 6 min for 5.4 km in Mumbai), which made ETAs and time-based fares unrealistically low. |
| 28 | The fare is always **computed on the server** when a ride is booked; any price sent by the app is ignored | Claude | Stops a modified app from choosing its own fare. |
| 29 | The rider sees the trip **OTP**; the driver never receives it from the API | Claude | The OTP proves the right rider got in the car. |
| 30 | Live updates: the app authenticates over the **WebSocket with its first message** (not a URL parameter), then gets `refresh` signals and re-fetches | Claude | Keeps tokens out of URLs/logs; one simple message type for the app to handle. |
| 32 | Admin app's payment screens removed; dashboard shows **fares of completed rides** instead of revenue | Claude | Follows decision 15. |
| 39 | Added **DEMO.md**: setup, a scripted demo (driver onboarding → admin approval → ride with OTP → admin console), troubleshooting | Owner | Requested a step-by-step demo guide. |

## Round 3: well-engineered backend (TypeScript), then the web app

The owner asked for a backend "robust and well engineered like the big companies", without over-complicating it, plus working OAuth, a placeholder payment gateway, stored user activity, and rider/driver histories visible in the admin app.

| # | Decision | Who | Why |
|---|---|---|---|
| 42 | Keep **SQLite**; no Postgres/Redis/Docker | Owner | Don't over-complicate. Repositories keep all SQL in one layer, so a move to Postgres later touches only `shared/src/repos`. |
| 43 | Backend, shared core, admin app, dev OAuth, scripts and tests are **TypeScript** (strict) | Owner | Typed services and schemas catch mistakes before they run. |
| 44 | Node runs the `.ts` files directly (type stripping); `tsc` only type-checks. No build step, no `tsx` | Claude | Node 22.18+/24 supports it; one less tool and no `dist/` to keep in sync. Requires "erasable" TypeScript (no enums/namespaces/parameter properties). Engines raised to Node 22.18. |
| 45 | **TypeScript 6.0** pinned for the backend too | Claude (constraint) | typescript-eslint doesn't support TypeScript 7 yet . |
| 46 | Code is **ES modules** (`"type": "module"`) | Claude | Needed for native TypeScript; the modern Node default. |
| 47 | Layers: **routes → services → repositories**. Route handlers are thin (validate, call a service, serialize), so there is no separate controller file per module | Claude | The plan listed controllers; with handlers this small they would only add files. |
| 48 | The **ride lifecycle is a state machine** (`shared/src/domain/ride-state.ts`); every status change goes through it, with an optimistic lock on `rides.version` | Claude | Illegal moves (completing an unstarted trip, a rider "accepting") are impossible from any endpoint, and two drivers can't both accept. |
| 49 | **Versioned API at `/api/v1`**; `/api` stays as an alias with the old `{ error: "message" }` format | Claude | Older clients keep working unchanged while new clients get the stable contract. |
| 50 | One error format for v1: `{ error: { code, message, details? } }`, with codes in one catalogue that also fixes their HTTP status | Claude | Clients branch on codes, not on English messages. |
| 51 | **zod validation on every endpoint**, and the **OpenAPI 3.1** document (`/api/v1/openapi.json`, Swagger UI at `/docs` in development) is generated from the same schemas | Claude | Docs can't drift from the code. |
| 52 | **Idempotency-Key** on booking and checkout, stored 24 h per user | Claude | A double tap or network retry never books twice; same convention as Stripe/Razorpay. |
| 53 | **Cursor pagination** (`?cursor=&limit=`) on histories and admin lists | Claude | Stable pages while new rides keep arriving. |
| 54 | **Versioned SQL migrations** (`shared/src/db/migrations`, tracked in `PRAGMA user_version`), applied on start and by `npm run db:migrate` | Claude | Schema changes are reviewed files, and old dev databases upgrade in place. |
| 55 | Services emit **domain events** after committing; the **activity log** and **live updates** subscribe to them | Claude | Services don't need to know who listens. Live updates are now pushed immediately instead of polling every 2 s; a 10 s check remains for changes made by the admin app (another process). |
| 56 | **Payments return as a placeholder** (reverses decision 15): rider picks cash/card/UPI when booking; cash is marked paid at trip end; card/UPI go through a `PaymentGateway` interface with a **test-mode mock** (hosted page, HMAC-signed webhook, idempotent handling, admin refunds) | Owner + Claude | Real providers (Razorpay, Stripe) become one class each. |
| 57 | **Activity timeline per user** (`activity_events`, with IP and user agent) for sign-ins, onboarding, every ride step, payments and admin decisions | Owner | Shown on the new admin user page. `audit_log` stays for admin actions. |
| 58 | Admin app gets a **user page** (rides taken, trips made, payments, activity) and a **Payments** page | Owner | Requested visibility of all rides and trips. |
| 60 | **MapTiler** for map tiles (`MAPTILER_KEY`), CARTO as fallback | Owner | CARTO's free tiles now show an "API KEY REQUIRED" watermark. |
| 61 | Quality gates: `npm run check` (type-check, ESLint, 80% line coverage), Prettier, and **Node 22.18+ / 24** | Owner | Requested. |
| 62 | **Feature folders**: each feature has `router.ts` + `schemas.ts` in `backend/src/features/<x>/` and `service.ts` + `repository.ts` in `shared/src/features/<x>/`; cross-cutting code in `core/`, database in `db/` | Owner | Code for one feature sits together. `shared/` stays a separate package because the admin app reuses the services. |
| 63 | **SQL only in repositories** (plus small infrastructure logs in `shared/src/core`: SMS, audit, idempotency, sessions) | Claude | Token and OTP queries moved out of their services; services decide transactions. |
| 64 | Removed dead code: `verifyCsrf` (and the CSRF exemption for multipart forms, which no admin form uses), `stopRecording`, `isAppError`, `nextStatuses`, unused re-exports, the duplicate `rasterTileUrl` config field, the empty `frontend/` and the finished plan document | Owner | Behaviour unchanged; the CSRF exemption removal makes every admin form post require a token. |
| 65 | Kept: workspaces (one `package.json` per app), one `tests/` folder, the `architecture/` diagram, the legacy `/api` alias | Owner | |

## Round 4: run the app in a desktop browser

The owner wanted to develop and demo RideShare on the PC, in a desktop browser.

| # | Decision | Who | Why |
|---|---|---|---|
| 70 | In the browser the sign-in token is kept in **sessionStorage**: one sign-in per tab | Claude | Rider and driver side by side in one browser. Fine for development and demos; a public web app should use an HttpOnly cookie instead. |
| 72 | In the browser, when location is unavailable, the **driver uses the same fallback spot as the rider** (Ghatkopar) | Claude | Desktop browsers often have no location; without this the driver could never go online, and the demo would stop. |
| 73 | On a desktop screen the app is shown as a **phone-width (430 px) column** in the middle of the window | Claude | It's a phone app; full-width bottom sheets on a wide screen look broken. |

## Round 5: a web app

RideShare becomes a web application in the desktop browser, responsive enough for phone browsers later. Native iOS/Android apps are not a requirement.

| # | Decision | Who | Why |
|---|---|---|---|
| 78 | **Compact folder layout**: `server.ts`, `routes/`, `services/` (business logic + SQL), `lib/` (config, sessions, CSRF, errors), `db/`, `views/`, `public/`, `scripts/`, `tests/`, with one `package.json` | Owner + Claude | Adapted from a ChatGPT draft. Server code stays TypeScript (Node runs it directly); browser code is plain JavaScript. |
| 79 | `shared/` moved into `services/`, `lib/`, `db/`, `views/` and `public/`. Files import each other **directly by path** instead of through the `@rideshare/shared` package, and npm workspaces are gone | Claude | Every import shows the file it comes from. Removing the workspaces also dropped a stale `nodemon` install from the lock file; no package versions changed. |

## Round 6: Auth0 and JWT

The owner's requirement list asks for an IAM service with one admin, one passenger and one driver, JWTs and OpenStreetMap.

| # | Decision | Who | Why |
|---|---|---|---|
| 82 | **Auth0** is the IAM service. Users, passwords and the roles `admin`, `rider`, `driver` are managed in the Auth0 tenant (setup in `docs/auth0-setup.md`) | Owner | On the requirement list. Considered: Keycloak (self-hosted, more to run) and Microsoft Entra (heavier for a student project). |
| 83 | The apps sign in **directly with Auth0** (Authorization Code + PKCE), and the API is only a **resource server**: it verifies RS256 **JWT access tokens** (signature against Auth0's JWKS, `iss`, `aud`, `exp`) with `jose`. **Replaces 23** | Claude | The standard Auth0 design for a client app + API. PKCE fixes review issue #2: an intercepted code is useless without the app's verifier. `jose` was already installed as a dependency of `openid-client`, so no new library. |
| 84 | Roles reach the API in a namespaced custom claim, **`https://rideshare.app/roles`**, added by an Auth0 Post-Login Action. `admin` is required for the admin website (replaces the `ADMIN_EMAILS` list). An Auth0 `rider`/`driver` role sets the account type; users without one still choose in onboarding | Claude | Roles managed in one place. Self sign-ups (e.g. with Google) still work without an admin assigning a role first. |
| 85 | Direct Google/Apple sign-in, the API's own bearer tokens and the one-time login codes are **removed** (migration `003` drops their tables). Google can come back as an Auth0 social connection | Owner | One sign-in path to secure and explain. |
| 86 | JWTs can't be revoked, so **suspension is enforced by checking the account status** on every API request and live-update check. The admin website's session ends when its ID token expires; the live-update socket closes when its access token expires | Claude | Keeps the "suspend signs them out everywhere" behaviour without a token blocklist. |
| 87 | **Dev sign-in (`mock-oauth/`) imitates Auth0**: public PKCE client, JWT access tokens with the audience and roles claim, rotating refresh tokens, `/oauth/revoke`. It runs only while `AUTH0_*` is unset, never in production | Claude | Tests and offline development exercise the same code path as Auth0, and the API trusts exactly one issuer at a time. |

## Round 7: merged into uber-video-run (React web app, Ola Maps, ride features)

The owner merged RideShare into the uber-video-run project: RideShare's backend and Auth0 sign-in, uber-video-run's React web app. The earlier Expo mobile app is not part of this project.

| # | Decision | Who | Why |
|---|---|---|---|
| 91 | RideShare's server (`backend/`, `services/`, `lib/`, `db/`, admin app, dev sign-in, tests) lives in `uber-video-run/Backend`; the old MongoDB/Express backend is replaced (kept in git history) | Owner | One stronger backend; SQLite instead of MongoDB means no database server or Docker |
| 92 | The client is a **React + Vite web app** (`frontend/`), phone-width, signing in with **Auth0 Authorization Code + PKCE** straight from the browser; tokens in sessionStorage (one sign-in per tab) | Owner | What the owner was already testing in the browser. Same Auth0 design as decision 83 |
| 93 | Vite proxies `/api`, `/ws` and `/pay` to the API | Claude | No CORS for the API; the WebSocket and the test checkout page work through the same origin |
| 94 | **Ola Maps first** for search, reverse geocoding, routes (traffic-aware) and map tiles; **OpenStreetMap** (Nominatim, OSRM, OSM tiles) when Ola has no key or fails | Owner | Better Indian addresses; never down to nothing |
| 95 | **Three pricing segments** in India time, fixed at booking: normal ×1, peak 08:00-11:00 and 17:00-20:00 ×1.5, late night 00:00-05:00 ×1.3. The multiplier applies to the whole fare, minimum included | Owner (times, multipliers), Claude (minimum) | Configurable in `services/rides/fare.ts`; matches how Uber and Ola apply surge |
| 96 | The fare breakdown (base, distance, time, multiplier) is stored on the ride for receipts | Claude | A receipt must show what was charged even if the rate card changes later |
| 97 | The **trip OTP is created when the driver taps "I've arrived"**, expires after **15 minutes**, and is replaced after **3 wrong tries**; the rider can ask for a new code. A trip can no longer start straight from "accepted" | Owner (timing, expiry), Claude (retries) | The code can't be shared or guessed before the driver is actually there |
| 98 | **Rider-driver chat** per ride, from acceptance until the trip ends; read-only afterwards and visible to admins; quick replies; delivered through the existing live-update refresh | Owner | Contact without sharing phone numbers |
| 99 | **Two-way ratings** after a completed trip (1-5 stars, tags, comment), once per person per ride; averages shown on driver/rider cards and in the admin app | Owner | |
| 100 | Driver onboarding adds **licence expiry, vehicle year, insurance certificate and insurance expiry**; expired documents are refused. No Aadhaar or other government ID numbers are stored | Owner (fields), Claude (no ID numbers) | Enough to verify a driver without holding very sensitive data |
| 101 | Extras: cancellation reasons and a **₹30 fee** (to the driver) when a rider cancels after the driver arrived; **SOS** (alerts support, logged, shown on the admin ride page, offers 112); **share-trip link** (public, no phones or OTP); **saved places**; **receipts**; ride history with ratings; **nearby cabs** for riders (rounded positions, no names); **hours online** for drivers | Owner (approved list) | |
| 102 | **Folder tidy-up**: all server code now lives under `Backend/src/` (`api/` replaces the confusing `backend/src/`, `admin/` replaces `apps/admin/`, plus `services/`, `lib/`, `db/`, `mock-oauth/`); `decision.md`, `DEMO.md` and `architecture/` moved into `docs/`. No code changes beyond import and config paths | Owner | One obvious place for code; the folder called backend inside Backend is gone. Earlier rows keep the old paths as history. |
| 103 | **One server for deployment** (`src/server.ts`, `npm start`): the built web app at `/`, the API at `/api`, the admin site at `/admin` and the test sign-in at `/oauth`, all behind one address set by `PUBLIC_URL`. The admin site and dev sign-in work the same standalone (`npm run dev`, own ports) or mounted: their links and redirects get the path prefix from the URL they are configured with | Claude (recommended), Owner (approved) | Free hosts give one public port. No extra proxy process, no CORS, and Auth0 callback URLs stay simple. |
| 104 | **`DEMO_MODE=true`** allows the dev sign-in and demo data in production, so a public demo can be tried with one click. Off by default; production without it still requires Auth0 | Claude (recommended), Owner (approved) | A recruiter shouldn't have to sign up. Anyone can be the admin in a demo, so it is fake data only. |
| 105 | **Dockerfile + `render.yaml`** (free Render web service), and CI builds the image | Claude | A live link beats a README. The container is also the portable way to run it elsewhere. |
| 106 | **Stay on SQL (SQLite now, Postgres next), not MongoDB.** MongoDB was considered for a "MERN" label and rejected; the owner is also more familiar with Postgres. Rides, payments, OTP attempts and ratings are related records that change together, and the data layer (about 15 files, 4 migrations, the tests) would have to be rewritten and made asynchronous | Owner (decided), Claude (advised) | Same async rewrite is needed for Postgres, but the SQL, schema and tests carry over, and a hosted Postgres also gives data that survives restarts. |
| 107 | **Node 24 required** (was 22.18+). The tests run with `--test-isolation=none`, which Node 22 does not have | Claude | CI failed on Node 22; one supported version is simpler. |
| 108 | **Security hardening after a review**: online payments (card/UPI) are off outside development and the demo because the test checkout lets the payer approve their own payment; a per-IP API ceiling plus tighter per-route limits (place search, booking, chat, share link, driver location); place search needs a finished onboarding; a CSP, HSTS and friends on the web app; one-time codes keyed-hashed and hidden from logs and the database in real deployments; share links expire an hour after the trip; the demo refuses to start on a database with real accounts; implausible driver position jumps are rejected in real deployments | Claude | Findings from a senior-developer style review. Remaining known limits (no real SMS or payment provider, SQLite on local disk, no encryption at rest) are listed in the README. |
| 109 | **`npm audit` runs in CI** (high severity and up, production dependencies) (Dependabot was tried and removed: it opened 15 update branches at once, several for major jumps the project isn't built for, and it was more noise than value) | Claude | Dependency advisories (`ws`, `multer`, `body-parser`, `react-router`) were the easiest real findings to miss. `react-router-dom` moved to v7 to clear its advisories. |
| 110 | **Dispatch housekeeping** (`services/dispatch`): a ride request nobody takes within 5 minutes is cancelled by the system ("No drivers available", no fee); a driver who has not reported a position for 2 minutes is taken offline and hidden from "cabs nearby" straight away; an accepted or arrived ride of such a driver goes back to the queue with a fresh 5-minute wait; a trip in progress is never touched. The driver's app now also reports its position every 30 seconds while online, so standing still is not mistaken for gone. Limits are `REQUEST_TTL_SECONDS`, `DRIVER_FRESH_SECONDS` and `SWEEP_SECONDS` | Claude (found in a fresh-eyes review), Owner (asked for the fix) | Before this, a closed tab left a ghost cab on every rider's map and an unanswered request stayed "Finding a driver" for ever. A timer in the API process is enough for one instance; with several instances the same sweep is safe to run twice (each ride change is version-checked), but it would need a lock or a job queue to avoid duplicate work. |
| 111 | **Second folder tidy-up**: `Backend/` is now `backend/`; all guides live in the root `docs/` (`DEMO.md` is `demo.md`); `lib/` is gone, split by purpose into `config.ts`, `shared/` (types, errors, events, security...), `services/audit`, `services/notifications` and `admin/` (the pieces only the admin site uses, with its `views/` and `public/` folders, which used to sit outside `src/`); the dev-only sign-in and seed data are in `src/dev/`; the two `errors.ts` and two `idempotency.ts` files now have different names (`error-handler.ts`, `idempotency-store.ts`); tests are grouped into `unit/`, `services/`, `api/` and `deploy/`; the web app's loose pages are grouped into `auth/`, `trips/` and `rider/`; a stray root `package-lock.json` was removed. Imports and paths only, no behaviour change | Owner (asked for it), Claude | Easier to find where a bug lives: a folder name says what its files are for, and nothing has the same name as another file. Earlier rows keep the old paths as history. |
| 112 | **Browser tests with Playwright** in `e2e/`: they start the built app as one production-mode demo server on a fresh database and drive it like users (two browsers complete a trip with the OTP; onboarding with the demo SMS code; admin sign-in). They are not in CI yet | Owner (asked for it), Claude | The unit and API tests cannot see the screens. The first run found a real bug: the admin sign-in cookie was marked HTTPS-only in production, so trying the production build on `http://localhost` (as the Dockerfile's `docker run` example does) bounced the admin back to the login page. It is now HTTPS-only only when the address is `https://`. |

## Round 8: a systems-design pass

The owner asked for the whole project to be reviewed from a systems-design point of view, using the video "Give Me 16 Minutes, I'll Give You 1000+ Hours of System Design Knowledge" as the checklist: implement what fits a project with no real users, and leave out what would only add moving parts. The full reasoning, the failure table and the load numbers are in [`system-design.md`](system-design.md).

| # | Decision | Who | Why |
|---|---|---|---|
| 113 | **Concurrency tests** (`tests/api/concurrency.test.ts`): five drivers accepting one ride, a double-tapped booking, a webhook delivered five times, a double complete and parallel wrong OTPs, all fired together over HTTP. Routing is made slow in these tests | Owner (approved the list), Claude | Races never show up when one person clicks around. With realistic routing latency the tests exposed a real bug: a double tap with one `Idempotency-Key` booked once but answered the other taps with "ride already in progress". |
| 114 | **Idempotency keys now serialise**: a request whose key is already running waits and then receives the first request's stored response (`api/core/idempotency.ts`). In-memory, so one process only | Claude | Fixes decision 52's gap above. A second instance would need the lock in the database. |
| 115 | **Route handlers can choose their own status.** The route wrapper used to overwrite it with the documented one | Claude | Found while testing readiness: `/health` could never return its 503 "degraded". |
| 116 | **Index migration 005 and a query-plan test** (`tests/unit/query-plans.test.ts`): added indexes for `otp_codes(user_id)`, `notifications(user_id)` and online drivers; dropped `idx_rides_rider` and `idx_rides_driver`, which the history indexes already cover. The test records every SQL statement a full ride runs and fails on any whole-table read that is not on an allow-list with a reason | Claude | An index speeds reads and slows every write, so each one should be justified by a query plan. The test turns that into a rule new code has to follow. A composite index for dispatch was considered and not added: the plan did not need it. |
| 117 | **Observability**: one structured log line per request in production (JSON with request id, route pattern, status, milliseconds, user), in-memory counters and latency percentiles, a heartbeat the sweeper writes to a `system_status` table (migration 006), `GET /api/v1/health/ready` (readiness, 503 when the database or the sweeper is down), and a **System health** card on the admin Overview | Claude (proposed), Owner (approved) | Liveness says the process is up; readiness says it can do its job. The heartbeat goes through the database so the admin site, a separate process in development, can show it. No monitoring service is needed at this size. |
| 118 | **Backups**: `VACUUM INTO` copies (consistent while the server runs, verified with SQLite's integrity check, written to a temporary name and renamed), scheduled by the sweeper from the age of the newest file (`BACKUP_EVERY_HOURS`, production default 24, `BACKUP_KEEP` 7), automatically before any migration on an existing database, on demand with `npm run db:backup`, restored with `npm run db:restore` (which keeps the database it replaces). Uploaded documents are not included | Claude (proposed), Owner (approved) | A backup nobody has restored is a hope: the tests restore. Copying the `.db` file by hand loses the write-ahead log, which a test demonstrates. A backup on the same disk does not survive losing it; that is Postgres's job later (decision 106). |
| 119 | **Load test** (`npm run loadtest`): starts its own throwaway server, drives five read endpoints at 1, 10, 50 and 200 requests in flight, and times raw database writes | Claude (proposed), Owner (approved) | Turns "scale out when needed" from a guess into a number. First result: one process serves 300-850 requests per second per read endpoint without errors. |
| 120 | **Pending: SQLite `synchronous`.** The default (`FULL`) allows about 270 commits per second; `NORMAL` allows about 11,000 but can lose the last few commits on a power cut. Left on `FULL`: nothing is near the write limit and payments are involved | Claude (measured), Owner to decide if write load ever matters | Durability against speed is the owner's call. |
| 121 | **CI boots the container** and runs `scripts/smoke.ts` against it (web app, API, readiness, admin site, sign-in, security headers, docs hidden in production). The same script runs against the live address with `npm run smoke -- <url>`. Rollback steps are in `deploy.md` | Claude (proposed), Owner (approved) | A build that compiles is not a build that starts. Docker isn't installed on the development PC, so the container steps were checked by YAML validation and by running the smoke script against the real server; CI's first run is their first true test. |
| 122 | **Not done, on purpose**: Redis, Kafka, microservices, gRPC, read replicas, sharding, Elasticsearch / column / time-series databases, percentage rollouts, a NoSQL switch. Each has a trigger in `system-design.md` section 4 | Owner, Claude | They solve problems this project does not have yet. The doc also lists the eight in-memory places that must change before a second server instance can run. |

## Round 9: real Auth0 sign-in on the public demo

In an interview the live demo showed a test-account picker (fake `@example.test` accounts, no passwords) while the project was described as using Auth0 and role-based access control. The code had both; the demo hid them.

| # | Decision | Who | Why |
|---|---|---|---|
| 123 | **`DEMO_REAL_LOGIN=true`** keeps `DEMO_MODE`'s fake data and on-screen SMS codes but signs in through Auth0 (`config.ts`). Default behaviour is unchanged: `DEMO_MODE` alone still ignores Auth0 settings, and the test sign-in door is not mounted when Auth0 is on. If the flag is set without the `AUTH0_*` values the demo falls back to the picker instead of failing to start | Owner (asked for real login in the demo), Claude | Strict production mode cannot be used for a demo: the SMS code is hidden without a real SMS provider, there is no seed data, and every driver would need admin approval after each wipe. The hybrid keeps the demo usable and the login real. |
| 124 | **Seed emails and the safety check.** `DEMO_RIDER_EMAIL` and `DEMO_DRIVER_EMAIL` rename the seeded rider and driver so a verified Auth0 account with that email lands in a populated account. The "database holds real people, refuse to start in demo mode" check now applies only when the test sign-in is enabled | Claude | Linking is by verified email only (decision on identity linking). With real sign-in people legitimately appear in the database; the check exists to stop the open test door being used on real data. |
| 125 | **Roles are visible**: `GET /me` returns `auth: { provider, roles, expiresAt }` from the verified token, the web app menu shows an Access card (roles, what they allow, token lifetime) and the admin console header shows the roles it let the admin in with | Claude | RBAC that cannot be seen cannot be demonstrated. Everything shown comes from the verified token, not from the app's own guess. |
| 126 | **`DEMO_ACCOUNT_HINT`** is optional text on the welcome page for the demo logins. It is set on the host, not in git, and is public | Claude | An interviewer needs credentials to try; they should not live in the repository. Use throwaway accounts only. |
