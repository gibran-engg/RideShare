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
| Admin site, **Overview → System health** | Uptime, requests served, server errors, typical and slow response times, live connections, the last sweep, database size and which database engine is in use. |
| Render **Logs** | In production every request is one JSON line: `{"message":"GET /api/v1/rides","requestId":"…","route":"/api/v1/rides","status":201,"ms":42,"userId":7}`. The `requestId` is also sent to the app in the `X-Request-Id` header, so a user's error can be found by id. Health checks are left out. |

When a page is slow, the Slowest routes line on the System health card says which route, and `npm test` fails if a new query reads a whole table without an index (`tests/unit/query-plans.test.ts`).

## Rolling back

Two different things can go wrong, and they are undone differently.

**The code is bad, the data is fine** (a bug, a broken screen). Put the old version back:

- In Render, open the service → **Deploys**, pick the last good one and roll back to it (check the dashboard: on some plans this is a button, on others you redeploy that commit); or
- `git revert <bad commit>` and push. CI runs the smoke test on the revert before it deploys.

Then run the smoke test. Migrations only move forward, and so far each one has only added things (a table, a column) or dropped an unused index, so the previous version of the code keeps working on the newer database. If a future migration renames or removes something the old code uses, roll back by restoring a Supabase backup taken before the deploy.

**The data is bad** (a bad migration, a bug that deleted or overwrote rows). The database is Supabase's, so its backups are the safety net:

1. In Supabase, **Database → Backups** lists the daily backups (restore from one, or use point-in-time recovery if the plan includes it). Restoring replaces the whole database, so stop the app first.
2. For a copy of your own before a risky change, run `pg_dump "$DATABASE_URL" > before.sql` from a machine with the Postgres tools (use the Session pooler URL; keep the file private, it holds real data), and `psql "$DATABASE_URL" < before.sql` to put it back into an empty database.
3. Start the app. Migrations are recorded in `schema_migrations` and only run if missing.

Without `DATABASE_URL` the app keeps a throwaway PGlite database in `data/pglite` (the fake-data demo). That one is not backed up and is wiped by a free Render restart; it is re-seeded at every start.

Uploaded documents (a driver's licence, RC and insurance) are files, not rows, so they need their own home. By default they go in a folder (`data/uploads`), which Render's free plan wipes on every restart: fine for the demo, wrong for real drivers. For a real deployment keep them in Supabase Storage:

1. In Supabase, **Project Settings → API Keys**, copy the **secret** key. It can read and write everything in the project, so it goes only into Render's Environment tab (and your own `backend/.env` if you want to try it locally). Never put it in the web app, git or chat.
2. In Render's Environment tab set `DOCUMENT_STORAGE=supabase` and `SUPABASE_SECRET_KEY=<that key>`. `SUPABASE_URL` is already set for sign-in. The bucket is called `driver-documents` unless you set `SUPABASE_STORAGE_BUCKET`.
3. That is all: the first upload creates the bucket as **private**, so a file can only be fetched by the server, and the admin site checks the admin's sign-in before serving it. You can see the files under **Storage** in Supabase.

Existing files are not moved. Documents already saved in a folder stay there; switch before real drivers upload, or copy the folder's files into the bucket under the same names. The app starts with a warning in the logs if it is a real (non-demo) deployment still keeping documents in a folder.

## Keeping Supabase awake

A free Supabase project is paused after a week with little database activity, and then nobody can sign in. `.github/workflows/keepalive.yml` calls `/api/v1/health` (which runs a real query) on Tuesdays and Fridays. To switch it on, in the GitHub repository open **Settings → Secrets and variables → Actions → Variables** and add `KEEPALIVE_URL` = your Render address (`https://your-service.onrender.com`, no slash at the end). Until you do it does nothing. If the database is down the run fails and GitHub emails you. GitHub stops scheduled runs after 60 days with no commits to the repository; pressing **Run workflow** on the Actions page starts them again.

## Real sign-in (Auth0) instead of the demo

Leave `DEMO_MODE` off and set `AUTH0_*` as in [auth0-setup.md](auth0-setup.md). In the two Auth0 applications, add your public address:

| Application | Setting | Value |
|---|---|---|
| RideShare App (SPA) | Allowed Callback URLs | `https://YOUR-HOST/auth` |
| RideShare App (SPA) | Allowed Logout URLs, Allowed Web Origins | `https://YOUR-HOST` |
| RideShare Admin (Regular Web) | Allowed Callback URLs | `https://YOUR-HOST/admin/auth/auth0/callback` |
| RideShare Admin (Regular Web) | Allowed Logout URLs | `https://YOUR-HOST/admin/login` |

For anything real, set `DATABASE_URL` to a Postgres that survives restarts (Supabase: **Connect → Session pooler**) instead of the throwaway demo database; tables are created on the first start.

### The public demo with real Auth0 sign-in (what to show in an interview)

`DEMO_MODE=true` alone gives the **test-account picker**: fake `@example.test` accounts, no passwords. That is safe to hand out but it is not Auth0. To show real sign-in and role-based access on the live demo, keep `DEMO_MODE=true` (fake data, SMS codes shown on screen, seeded rides) and add **`DEMO_REAL_LOGIN=true`** plus the Auth0 values. Sign-in then goes through Auth0, the test sign-in is not mounted at all, and the roles come from the signed JWT.

1. **Auth0 dashboard.** In the *RideShare App* and *RideShare Admin* applications add the table's values above, using `https://rideshare-430x.onrender.com` as `YOUR-HOST`. Roles `admin`, `rider`, `driver` and the "Add roles to tokens" Action from [auth0-setup.md](auth0-setup.md) must already exist in the tenant. Create three users there (rider, driver, admin), assign each its role, and **mark their emails verified** (user → *Verify Email*, or set `email_verified` in the dashboard): RideShare links a verified email to the seeded account, never an unverified one.
2. **Render, Environment tab.** Set `DEMO_REAL_LOGIN=true`, `AUTH0_DOMAIN`, `AUTH0_AUDIENCE`, `AUTH0_APP_CLIENT_ID`, `AUTH0_ADMIN_CLIENT_ID`, `AUTH0_ADMIN_CLIENT_SECRET` (type these in yourself; they are `sync: false` in `render.yaml`, so they never touch git). Optional: `DEMO_RIDER_EMAIL` and `DEMO_DRIVER_EMAIL` set to your Auth0 rider and driver emails, so signing in as them lands in a ready account (past rides, an approved driver) even after Render wipes the disk on a restart. `DEMO_ACCOUNT_HINT` is free text under the sign-in buttons, for example the demo logins; it is public, so use throwaway accounts only.
3. **Redeploy**, then `npm run smoke -- https://rideshare-430x.onrender.com`. The welcome page should show *Continue with Google* / *Sign in with email* and a "Demo" note, `/admin/login` should say Auth0, and once signed in the menu's **Access** card lists the roles from the token (the admin console header shows them too).

What the demo shows an interviewer: Auth0 (hosted login, Google, Authorization Code + PKCE), RS256 JWTs verified against the tenant's JWKS, a roles claim set by an Auth0 Action, the same role deciding what the API allows (rider token on a driver route returns 403) and who may open the admin console.

Things to know: a missing or wrong `AUTH0_*` value makes the demo fall back to the test picker (it does not break, but you would be back to fake logins, so check step 3). Anyone can sign up through Auth0 on a public demo and will see the fake data; their accounts are real rows, so the "fake accounts only" safety check applies to the test picker only. Render's free plan sleeps after 15 minutes (about a minute to wake): open the site before an interview. Auth0's free tier has a monthly active-user limit, which a demo will not reach.

## The database connection is verified

The connection to Supabase is encrypted and its certificate is checked, so nobody on the network can pose as the database and
read the password or the data. Supabase signs its certificates with its own authority, which Node does not know, so that
authority's root certificate is kept in `backend/certs/supabase-root-2021-ca.crt` and trusted **in addition to** Node's own list.
There is nothing to set on Render.

- **It expires in April 2031.** Before then, download the new root from Supabase (Project Settings → Database → SSL
  Configuration), replace the file, and update the fingerprint in `tests/unit/database-ssl.test.ts`. If connections suddenly fail with
  "certificate has expired" or "self-signed certificate in certificate chain", this is the first place to look.
- **To check the file yourself**, download Supabase's certificate and compare its SHA-256 fingerprint with the one the test
  pins (`80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA`).
- `DATABASE_SSL_VERIFY=false` turns the check off. It exists for debugging, and it makes the connection open to impersonation.
- A different database host with its own authority: save its root certificate as a PEM file and set `DATABASE_SSL_CA` to its path.
