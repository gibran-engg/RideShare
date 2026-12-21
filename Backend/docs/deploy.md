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
2. On [render.com](https://render.com): **New → Blueprint**, pick the repository. Render reads [`render.yaml`](../../render.yaml) and builds the [`Dockerfile`](../../Dockerfile).
3. Leave the two optional map keys empty (or paste your Ola Maps key), then **Apply**.
4. When the build is green, open the `https://….onrender.com` address. Click **Try the demo**.
5. Put that link in the repository's About box and at the top of the README.

Things to know about the free plan:

- The service **sleeps after 15 minutes without visitors**; the first visit afterwards takes about 30 seconds. Say so in the README ("first load may take a moment").
- The disk is **not kept**: every restart starts from a fresh database with the demo data. That suits a demo. Don't use it for real users.

## Option 2: any Docker host

```bash
docker build -t rideshare .
docker run -p 3000:3000 \
  -e DEMO_MODE=true -e PUBLIC_URL=http://localhost:3000 \
  -e SESSION_SECRET=change-me -e PAYMENT_WEBHOOK_SECRET=change-me \
  rideshare
```

Add `-v rideshare-data:/app/Backend/data` to keep the database and uploads between restarts.

## Without the container

```bash
cd frontend && npm ci && npm run build      # builds frontend/dist
cd ../Backend && npm ci
PUBLIC_URL=http://localhost:3000 DEMO_MODE=true npm start
```

## Real sign-in (Auth0) instead of the demo

Leave `DEMO_MODE` off and set `AUTH0_*` as in [auth0-setup.md](auth0-setup.md). In the two Auth0 applications, add your public address:

| Application | Setting | Value |
|---|---|---|
| RideShare App (SPA) | Allowed Callback URLs | `https://YOUR-HOST/auth` |
| RideShare App (SPA) | Allowed Logout URLs, Allowed Web Origins | `https://YOUR-HOST` |
| RideShare Admin (Regular Web) | Allowed Callback URLs | `https://YOUR-HOST/admin/auth/auth0/callback` |
| RideShare Admin (Regular Web) | Allowed Logout URLs | `https://YOUR-HOST/admin/login` |

Keep a real database somewhere that survives restarts (a Render disk, Fly volume or a managed Postgres, which would be the next step for this project).
