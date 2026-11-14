# Running a RideShare demo

This guide sets up a live demo of the web app from scratch and walks through it. Plan **10 minutes** for setup the first time, **2 minutes** before each demo, and **about 12 minutes** for the demo itself.

You'll show four things:
1. **Onboarding:** a new driver signs up and is approved by an admin.
2. **A full ride:** a rider books, a driver accepts, the trip starts with an OTP and completes.
3. **The admin console:** every user's rides, payments and activity timeline; refunds; SMS and audit logs.
4. **The API:** interactive documentation of every endpoint.

> The project has two folders: `Backend/` (API, admin site, dev sign-in) and `frontend/` (the web app). Run backend commands from `Backend/` and frontend commands from `frontend/`. The commands work in PowerShell and in bash.

---

## 1. What you need

| Item | Notes |
|---|---|
| **Node.js 22.18 or newer** (24 recommended) | Check with `node -v`. The backend is TypeScript that Node runs directly, so older versions won't start it. |
| A desktop browser (Chrome or Edge) | The demo runs in the browser at phone width. No phone or app install is needed. |
| **Internet access** | Map tiles, place search and routes come from online map services (Ola Maps with a key, OpenStreetMap without). |

Auth0 is **not** needed for the demo: until `AUTH0_*` is set in `Backend/.env`, the sign-in buttons open a local **dev sign-in** where you pick a test account. See [Optional: real Auth0 sign-in](#optional-real-auth0-sign-in).

---

## 2. One-time setup

**1. Install the backend packages** (from `Backend/`):

```bash
cd Backend
npm install
```

**2. Install the web app packages** (from the project root):

```bash
cd ../frontend
npm install
```

**3. Optional settings files.** Every backend value has a development default, so this is only needed for map keys or real Auth0 sign-in:

- `Backend/.env`: copy `Backend/.env.example` to `Backend/.env`. `OLA_MAPS_API_KEY` gives better place search and routes.
- `frontend/.env`: copy `frontend/.env.example` to `frontend/.env`. `VITE_OLA_MAPS_API_KEY` gives the map tiles.

Without keys the app falls back to OpenStreetMap: it works, but place search is slower (the public server allows about one request per second).

**4. Check everything works** (from `Backend/`). This type-checks, lints and runs the tests; it should end with `fail 0`:

```bash
cd ../Backend
npm run check
```

---

## 3. Before every demo (2 minutes)

### 3.1 Start from clean demo data

Stop `npm run dev` if it's running (**Ctrl+C**), then from `Backend/`:

```bash
npm run db:reset
```

This deletes the local database and uploaded documents, then loads the demo accounts. **Do this before every demo.** Rehearsals leave behind rides and drivers that otherwise show up on the next run.

| Account | What it is |
|---|---|
| `rider@example.test` | **Asha Rider**: ready to book, with Home and Work saved and **4 past rides** (cash paid, card paid, UPI awaiting payment, one cancelled) |
| `driver@example.test` | **Ravi Driver**: approved **car** driver near Ghatkopar, who made those trips |
| `pending.driver@example.test` | **Priya Pending**: driver waiting for approval |
| `newdriver@example.test`, `newrider@example.test` | **Neha Newdriver** and **Kabir Newrider**: fresh accounts for showing onboarding (created on first sign-in) |
| `admin@example.test` | **Platform Admin** for the admin site |

### 3.2 Start the servers

**Terminal 1** (from `Backend/`): the API, the admin site and the dev sign-in.

```bash
npm run dev
```

Wait until the API, admin and dev sign-in lines say they're running (API on port 3000, admin on 3002, dev sign-in on 4000). **Leave this terminal open**: SMS codes and the trip OTP are printed here.

**Terminal 2** (from `frontend/`): the web app.

```bash
npm run dev
```

### 3.3 Open the app

Open **http://localhost:5173** (exactly this address; sign-in returns there). You should see the **RideShare** welcome screen.

**Quick checks:**
- [ ] http://localhost:3000/api/v1/health shows `"status":"ok"`
- [ ] http://localhost:3002 shows the Admin console sign-in page
- [ ] http://localhost:3000/docs shows the API documentation
- [ ] The welcome screen shows **Continue with Google**, **Sign in with email** and an amber "Development mode" note
- [ ] The browser's location permission is allowed for localhost (see the next section)

### 3.4 Two roles, two tabs

**Each browser tab has its own sign-in.** Use one tab for the rider and a second tab for the driver; a normal window plus a private window also works. A reload keeps you signed in; closing the tab signs you out.

**Location matters for matching.** A driver only sees requests within **12 km** of their position.
- If the browser shares your real location, the driver is placed there. Then pick a pickup within 12 km of where the driver tab is.
- If location is blocked or unavailable, the driver tab uses a demo position in central Mumbai and shows an amber note saying so. The rider then sets the pickup by search ("Set your pickup").
- **Moving the driver:** tap **Set my location** in that amber note and search for a place. The driver is placed there, so you can demo anywhere (for example Mira Road). Without it, **choose a pickup within 12 km of central Mumbai** (Ghatkopar, Vidyavihar, Powai), or the driver won't see the request.
- With no real location, the driver's car moves by itself: to the pickup after accepting, then along the route once the trip starts, so the rider's map shows it driving.
- The simplest reliable demo: block location in both tabs and use Ghatkopar-area places, or set the driver's location next to the rider's pickup.

---

## 4. The demo script

### Part A: Driver onboarding (about 3 minutes)

*Shows: sign-in, phone verification, document upload, admin approval, live updates.*

**Driver tab:**
1. On the welcome screen, click **Sign in with email**. The dev sign-in page opens; this is the real OAuth flow (with PKCE), with a local provider standing in for Auth0.
2. Pick **Neha Newdriver** (`newdriver@example.test`).
3. Choose **Drive**, check the name, enter any 10-digit mobile number and click **Continue**.
4. The next screen shows the 6-digit code in an amber "Development" note (it's also in terminal 1). Enter it and click **Verify**.
5. Fill in **Your licence and vehicle**:
   - Licence number `MH04 20200098765`, valid until any future date
   - Vehicle type **Car** (so the rider's car bookings can reach this driver)
   - Make `Hyundai`, model `Aura`, year `2022`, colour `Grey`, registration `MH 04 XY 4321`
   - Insurance valid until any future date
   - Upload a file for the licence, the RC and the insurance certificate. Use the three ready-made files in `Backend/docs/demo-documents/` (`sample-licence.pdf`, `sample-rc.pdf`, `sample-insurance.pdf`), or any real JPG, PNG or PDF up to 8 MB. Other file types (Word, ZIP, or a renamed file) are refused, and the error names which document failed
6. Click **Submit for approval**. The screen says *"We're checking your documents"*. **Leave it open.**

**Admin tab** (http://localhost:3002):
1. Click the sign-in button, then pick **Platform Admin**.
2. Click **Verification**. Neha is listed next to *Priya Pending*.
3. Open Neha's entry. Point out the uploaded documents and details.
4. Click **Approve driver** and confirm.

**Back in the driver tab:** within a few seconds the waiting screen **changes by itself** to the driver map. That's the live update over the WebSocket.

> Optional: on *Priya Pending*, use **Request changes** with a reason to show the rejection path. The SMS appears in terminal 1 and in the admin **SMS log**.

### Part B: A full ride (about 5 minutes)

*Shows: the map, place search, upfront fares, live matching, the OTP check, chat and trip completion.*

**Driver tab:**
1. Use Neha from Part A, or sign out (menu, top left, then **Sign out**) and sign in with **Ravi Driver** (`driver@example.test`).
2. Click **Go online**. The button changes to *You're online · Go offline*.

**Rider tab:**
1. Click **Sign in with email**, then **Asha Rider** (`rider@example.test`).
2. If location is off, tap the pickup row and search for a place near Ghatkopar. Otherwise the pickup is filled in for you.
3. Tap **Where are you going?** and search a nearby place (for example `Powai`), or tap **Home** / **Work** under the pickup box.
4. The route is drawn and **Choose a ride** shows fares and trip times for **Bike, Auto and Car**. Tap **How is this calculated?** to show the fare breakdown.
5. Select **Car**, pick a payment method (**Cash**, **UPI** or **Card**) and click **Book Car · ₹…**. The screen shows *Finding your driver…*.

**Driver tab:** the request appears under **Ride requests near you**, with the fare, distance to pickup and trip distance. Click **Accept**.

**Rider tab:** the driver's name, vehicle and number plate appear, and the car shows on the map. **Chat**, **Share trip** and **SOS** buttons are available.

**Driver tab:**
1. Optionally click **Navigate**, which opens directions in a new tab.
2. Click **I've arrived at pickup**. The rider's screen changes to *has arrived* and shows the **4-digit trip OTP**.
3. Ask the rider for the OTP. First type a **wrong code** to show it's refused, then the right one, and click **Start trip**.
4. Click **Complete trip at …**.

**Rider tab:** after completion, rate the driver (stars, tags, comment). For a **Card** or **UPI** ride, **Pay now** opens the test-mode checkout page (no real money). Open the menu, then **Your rides**: the new ride is at the top, above Asha's 4 earlier rides, and its receipt is a click away.

**Driver tab:** the stats card (**Today**, **Trips today**, **Hours online**, **Rating**) now includes the fare.

> Also worth showing: **Chat** between the two tabs (numbers are never shared), **Share trip** (the link opens a live tracking page that works without signing in), and **SOS** (it alerts support; the admin sees it on the ride's page).

### Part C: Admin console (about 3 minutes)

On http://localhost:3002:
1. **Overview:** active rides, drivers online, pending verifications, completed fares and **payments received**.
2. **Users** → click **Asha Rider**. Her page has tabs:
   - **Rides taken:** every ride, including the one you just did, with fare, payment method and status.
   - **Payments:** cash and card paid, UPI *awaiting payment*.
   - **Activity:** her timeline: ride requested, accepted, started, completed, payment received.
3. Go back to **Users** → **Ravi Driver** (or Neha) → **Trips made**: the driver's side of the same rides, with earnings.
4. **Payments:** totals received, awaiting and refunded, and every payment. Open a **card** payment's ride and click **Refund payment** with a reason. The status changes to *Refunded*.
5. **Rides:** open the ride you just did and show each step with its timestamp.
6. **SMS log:** every message the platform sent.
7. **Users:** **Suspend user** on Asha and confirm. Her next request is refused with an "account suspended" error, and her live updates stop. **Reinstate user** afterwards.
8. **Audit:** the approval, refund and suspension are recorded with who did them.

### Part D: The API (about 1 minute, optional)

Open http://localhost:3000/docs. Every endpoint of `/api/v1` is listed with its inputs, outputs and error codes, generated from the same definitions the server uses to check requests. Good to point out:
- **Errors** always look like `{ "error": { "code": "RIDE_NOT_FOUND", "message": "…" } }`.
- **Booking and checkout** accept an `Idempotency-Key`, so a double tap never books twice.
- **`/me/rides`, `/me/trips`, `/me/payments`, `/me/activity`** are paginated histories.

Try **GET /health** with **Try it out** → **Execute**.

---

## Known limitations (say these out loud if asked)

These are deliberate gaps of a student project, not surprises:

- **Payments are test-mode.** Card and UPI use a mock checkout page (no real money). A real gateway would plug in behind the existing payment interface. After paying you land back on the home screen, and the rating prompt does not come back; a declined payment can't be retried from the app yet.
- **SMS is console-only.** Verification codes and OTPs are printed in terminal 1 and shown in the admin SMS log. There is no real SMS provider.
- **Google sign-in** works only when the Auth0 tenant has the Google connection enabled. **Apple sign-in is not implemented.**
- **Driver location in the browser:** a desktop browser may have no location, so the driver uses a demo position in Mumbai (changeable with **Set my location**) and the car drives the trip by itself. The driver's position is sent while the page is open and is not refreshed by a background heartbeat.
- **Dev sign-in is for development only.** It lets anyone sign in as any test account, so never expose this setup beyond your own machine.

---

## Optional: real Auth0 sign-in

1. Follow [docs/auth0-setup.md](docs/auth0-setup.md) to create the Auth0 API, the two applications and the roles Action.
2. In `Backend/.env` set `AUTH0_DOMAIN`, `AUTH0_AUDIENCE`, `AUTH0_APP_CLIENT_ID`, `AUTH0_ADMIN_CLIENT_ID` and `AUTH0_ADMIN_CLIENT_SECRET`.
3. In your Auth0 application add `http://localhost:5173/auth` to **Allowed Callback URLs** and `http://localhost:5173` to **Allowed Web Origins**, and enable the Google connection if you want **Continue with Google**.
4. Restart `npm run dev`. The amber "Development mode" note disappears from the welcome screen.

Give the admin account the `admin` role in Auth0; the admin site only lets in tokens that carry it.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| **`npm error Missing script`** | You're in the wrong folder. Backend commands run in `Backend/`, web app commands in `frontend/`. |
| **`npm run db:reset` says the database is in use** | Stop `npm run dev` with **Ctrl+C** first. |
| **`rm` / `-rf` errors in PowerShell** | Don't delete files by hand; use `npm run db:reset`. |
| **npm complains about the cache folder** | `Backend/.npmrc` points the npm cache at `D:\.npm-cache`. Create that folder, or remove the line on a machine without a D: drive. |
| **Browser: "Can't reach the RideShare API"** | Terminal 1 (`npm run dev` in `Backend/`) isn't running. |
| **Sign-in ends with an error page** | Open the app at exactly http://localhost:5173 and sign in again. The dev sign-in page lives on port 4000, so terminal 1 must still be running. |
| **Driver doesn't see the request** | The driver must be **online**, have the **same vehicle type** the rider chose (Ravi = Car), and be within **12 km** of the pickup. Use Ghatkopar-area places, or tap **Set my location** on the driver tab (see 3.4). |
| **A request or driver from an earlier run shows up** | Stop the servers, run `npm run db:reset`, and start again. |
| **Map is blank or has no streets** | The browser needs internet for map tiles. Without a map key the app falls back to OpenStreetMap. |
| **Place search is slow or finds nothing** | Without `OLA_MAPS_API_KEY` search uses the public Nominatim server (about one request per second), biased to Mumbai. Use the saved **Home** / **Work** chips, or set `GEO_VIEWBOX` and `GEO_COUNTRY_CODES` in `Backend/.env` for another city. |
| **Port already in use** | Another copy is still running. Close old terminals, or restart the PC. |

---

## After the demo

- Stop both terminals with **Ctrl+C**.
- To reset for the next demo, repeat [step 3.1](#31-start-from-clean-demo-data).

## Demo talking points

- **Sign-in:** OAuth 2.0 / OpenID Connect with Authorization Code + PKCE through Auth0. The API only verifies the signed JWT on each request; it never sees a password. The admin site signs in server-side and only admits tokens with the `admin` role.
- **Safety:** drivers are verified by an admin, trips only start with the rider's OTP, a rider's phone number is shared with a driver only once that driver accepts the ride, and the fare is always calculated on the server.
- **Reliable rides:** every ride follows fixed rules (requested → accepted → arrived → on trip → completed), so two drivers can't take the same ride and a trip can't be completed before it starts.
- **Payments:** cash today; card/UPI go through a payment-provider interface with a test-mode checkout, signed callbacks and refunds, so a real gateway can be added behind the same interface.
- **Records:** every rider's rides, every driver's trips, every payment and each user's activity are stored and visible to admins.
- **Live:** ride status, the driver's position and new requests are pushed over a WebSocket.
- **Engineering:** TypeScript, a versioned API with generated documentation, database migrations, automated tests, and a type-check, lint and coverage gate in `npm run check`.
- **Why each choice was made:** see [decision.md](decision.md).
