# Deploying RideShare

One container runs everything behind a single address: the web app at `/`, the API at `/api` (live updates on `/ws`), the admin site at `/admin`, and, in demo mode, the test sign-in at `/oauth`.

| Setting | What it does |
|---|---|
| `PUBLIC_URL` | The public address, e.g. `https://rideshare.onrender.com`. Render sets its own, so you don't need to. |
| `DEMO_MODE=true` | Shows the test-account sign-in (any Auth0 settings are ignored) and seeds fake demo data at start-up. **Fake data only**: anyone can sign in as the admin. |
| `SESSION_SECRET`, `PAYMENT_WEBHOOK_SECRET` | Long random strings (the Render blueprint generates them). |
| `OLA_MAPS_API_KEY`, `VITE_OLA_MAPS_API_KEY` | Optional. Without them the maps use OpenStreetMap. |

## Option 1: Render (free, about 10 minutes)

1. Push this repository to GitHub.
2. On [render.com](https://render.com): **New → Blueprint**, pick the repository. Render reads [`render.yaml`](../render.yaml) and builds the [`Dockerfile`](../Dockerfile).
3. Leave the two optional map keys empty (or paste your Ola Maps key), then **Apply**.
4. When the build is green, open the `https://….onrender.com` address. Click **Try the demo**.
5. Put that link in the repository's About box and at the top of the README.

Things to know about the free plan:

- The service **sleeps after 15 minutes without visitors**; the first visit afterwards takes about a minute. Say so in the README ("first load may take a moment").
- The disk is **not kept**: every restart starts from a fresh database with the demo data. That suits a demo. Don't use it for real users.

## Option 2: any Docker host

```bash
docker build -t rideshare .
docker run -p 3000:3000 \
  -e DEMO_MODE=true -e PUBLIC_URL=http://localhost:3000 \
  -e SESSION_SECRET=change-me -e PAYMENT_WEBHOOK_SECRET=change-me \
  rideshare
```

Add `-v rideshare-data:/app/backend/data` to keep the database and uploads between restarts.

## Without the container

```bash
cd frontend && npm ci && npm run build      # builds frontend/dist
cd ../backend && npm ci
PUBLIC_URL=http://localhost:3000 DEMO_MODE=true npm start
```

## After every deploy: smoke test

CI builds the image, starts it and runs the smoke test before anything is merged. After a real deploy, run the same checks against the live address:

```bash
cd backend
npm run smoke -- https://rideshare-430x.onrender.com
```

It takes a few seconds and checks that the web app, API, database, background sweeper, admin site and sign-in all answer, and that the security headers and the "docs are hidden in production" setting survived the deploy. It exits with an error and names the check that failed. On the free plan the first request after a sleep takes about a minute, so run it twice if the first attempt times out.

## Watching it run

| Where | What it tells you |
|---|---|
| `/api/v1/health` | **Liveness.** The process is up. Render's health check uses this. |
| `/api/v1/health/ready` | **Readiness.** The database answers *and* the sweeper (which expires stuck requests and frees rides from vanished drivers) has reported in the last minute. `503` when not. |
| Admin site, **Overview → System health** | Uptime, requests served, server errors, typical and slow response times, live connections, the last sweep, database size, newest backup. |
| Render **Logs** | In production every request is one JSON line: `{"message":"GET /api/v1/rides","requestId":"…","route":"/api/v1/rides","status":201,"ms":42,"userId":7}`. The `requestId` is also sent to the app in the `X-Request-Id` header, so a user's error can be found by id. Health checks are left out. |

When a page is slow, the Slowest routes line on the System health card says which route, and `npm test` fails if a new query reads a whole table without an index (`tests/unit/query-plans.test.ts`).

## Rolling back

Two different things can go wrong, and they are undone differently.

**The code is bad, the data is fine** (a bug, a broken screen). Put the old version back:

- In Render, open the service → **Deploys**, pick the last good one and roll back to it (check the dashboard: on some plans this is a button, on others you redeploy that commit); or
- `git revert <bad commit>` and push. CI runs the smoke test on the revert before it deploys.

Then run the smoke test. Migrations only move forward, and so far each one has only added things (a table, a column) or dropped an unused index, so the previous version of the code keeps working on the newer database. If a future migration renames or removes something the old code uses, roll back by restoring the pre-migration backup instead.

**The data is bad** (a bad migration, a bug that deleted or overwrote rows). Restore a backup:

1. Stop the server (a restore replaces the database file, which the server holds open).
2. `npm run db:restore -- latest` (or name a file; `npm run db:restore` lists them).
3. Start the server. The database it replaced is kept beside it as `*.before-restore-<time>`, so even a restore can be undone.

Backups come from three places, all consistent point-in-time copies made with SQLite's `VACUUM INTO` (never copy the `.db` file by hand while the server runs: recent writes live in the `-wal` file and are silently missing from a plain copy):

| Backup | When | Where |
|---|---|---|
| Scheduled | every `BACKUP_EVERY_HOURS` (production default 24; `0` turns it off), newest `BACKUP_KEEP` (7) kept | `BACKUP_DIR` (default `data/backups`) |
| Before a migration | automatically, whenever the server starts on an existing database that is about to be upgraded: `pre-migration-v<old version>-…db` | same folder |
| On demand | `npm run db:backup`, safe while the server runs | same folder |

Two limits to know: a backup on the same disk does not survive losing that disk (point `BACKUP_DIR` at a different volume, or copy the folder off the machine), and uploaded documents (`data/uploads`) are not in the database backups. On Render's free plan the disk is wiped on every restart, so there is nothing to restore; this is for a host with a persistent disk, or for the Postgres move.

## Real sign-in (Auth0) instead of the demo

Leave `DEMO_MODE` off and set `AUTH0_*` as in [auth0-setup.md](auth0-setup.md). In the two Auth0 applications, add your public address:

| Application | Setting | Value |
|---|---|---|
| RideShare App (SPA) | Allowed Callback URLs | `https://YOUR-HOST/auth` |
| RideShare App (SPA) | Allowed Logout URLs, Allowed Web Origins | `https://YOUR-HOST` |
| RideShare Admin (Regular Web) | Allowed Callback URLs | `https://YOUR-HOST/admin/auth/auth0/callback` |
| RideShare Admin (Regular Web) | Allowed Logout URLs | `https://YOUR-HOST/admin/login` |

Keep a real database somewhere that survives restarts (a Render disk, Fly volume or a managed Postgres, which would be the next step for this project).

### The public demo with real Auth0 sign-in (what to show in an interview)

`DEMO_MODE=true` alone gives the **test-account picker**: fake `@example.test` accounts, no passwords. That is safe to hand out but it is not Auth0. To show real sign-in and role-based access on the live demo, keep `DEMO_MODE=true` (fake data, SMS codes shown on screen, seeded rides) and add **`DEMO_REAL_LOGIN=true`** plus the Auth0 values. Sign-in then goes through Auth0, the test sign-in is not mounted at all, and the roles come from the signed JWT.

1. **Auth0 dashboard.** In the *RideShare App* and *RideShare Admin* applications add the table's values above, using `https://rideshare-430x.onrender.com` as `YOUR-HOST`. Roles `admin`, `rider`, `driver` and the "Add roles to tokens" Action from [auth0-setup.md](auth0-setup.md) must already exist in the tenant. Create three users there (rider, driver, admin), assign each its role, and **mark their emails verified** (user → *Verify Email*, or set `email_verified` in the dashboard): RideShare links a verified email to the seeded account, never an unverified one.
2. **Render, Environment tab.** Set `DEMO_REAL_LOGIN=true`, `AUTH0_DOMAIN`, `AUTH0_AUDIENCE`, `AUTH0_APP_CLIENT_ID`, `AUTH0_ADMIN_CLIENT_ID`, `AUTH0_ADMIN_CLIENT_SECRET` (type these in yourself; they are `sync: false` in `render.yaml`, so they never touch git). Optional: `DEMO_RIDER_EMAIL` and `DEMO_DRIVER_EMAIL` set to your Auth0 rider and driver emails, so signing in as them lands in a ready account (past rides, an approved driver) even after Render wipes the disk on a restart. `DEMO_ACCOUNT_HINT` is free text under the sign-in buttons, for example the demo logins; it is public, so use throwaway accounts only.
3. **Redeploy**, then `npm run smoke -- https://rideshare-430x.onrender.com`. The welcome page should show *Continue with Google* / *Sign in with email* and a "Demo" note, `/admin/login` should say Auth0, and once signed in the menu's **Access** card lists the roles from the token (the admin console header shows them too).

What the demo shows an interviewer: Auth0 (hosted login, Google, Authorization Code + PKCE), RS256 JWTs verified against the tenant's JWKS, a roles claim set by an Auth0 Action, the same role deciding what the API allows (rider token on a driver route returns 403) and who may open the admin console.

Things to know: a missing or wrong `AUTH0_*` value makes the demo fall back to the test picker (it does not break, but you would be back to fake logins, so check step 3). Anyone can sign up through Auth0 on a public demo and will see the fake data; their accounts are real rows, so the "fake accounts only" safety check applies to the test picker only. Render's free plan sleeps after 15 minutes (about a minute to wake): open the site before an interview. Auth0's free tier has a monthly active-user limit, which a demo will not reach.
