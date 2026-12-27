# Sign-in with Supabase Auth

RideShare's own screens (Google, or email + password with a 6-digit emailed code) sit on Supabase Auth. The API
verifies the JWT Supabase issues using Supabase's public keys (ES256, `/auth/v1/.well-known/jwks.json`); no secret is
shared with the API. Auth0 stays available (`AUTH_PROVIDER` unset) until Supabase is the only provider.

## 1. Project

1. Create a project at supabase.com (free plan). Untick **Enable Data API**: our backend talks to Postgres directly.
2. Copy the **project URL** and the **publishable key** (Project Settings → API Keys, starts `sb_publishable_`).
3. Check Project Settings → JWT Keys: the current key must be asymmetric (ECC P-256 or RSA).

## 2. Google

1. Google Cloud Console → Google Auth Platform: branding (app name, support email), Data access (scopes `openid`,
   `userinfo.email`, `userinfo.profile` only), Audience **External**.
2. Clients → Create client → **Web application**. Authorized JavaScript origins: `http://localhost:5173` (and your
   live address). Authorized redirect URI: `https://YOUR-PROJECT.supabase.co/auth/v1/callback`.
3. Supabase → Authentication → Sign In / Providers → **Google**: paste the client ID and secret. The secret lives
   there only; never in git or chat.
4. While the app is in *Testing*, only Audience → Test users can sign in. To go public, Google requires a home page
   and a privacy policy link (`/privacy` is served by the web app), and **no logo** (a logo triggers Google's
   verification). Then **Publish app**.

## 3. URLs

Authentication → URL Configuration: **Site URL** = where the app runs (`http://localhost:5173` while developing, the live
address when deployed). **Redirect URLs**: both `http://localhost:5173/**` and the live address `/**`.

## 4. Email: codes, not links

Sign-up and password reset use a typed 6-digit code, so they work from any browser or device.

1. Authentication → Emails → **SMTP Settings**: turn on custom SMTP (Supabase's built-in sender only emails your own
   team). Gmail works: host `smtp.gmail.com`, port `465`, your address as username and sender, and an **app password**
   (myaccount.google.com/apppasswords; needs 2-step verification) as the password.
2. Authentication → Emails → Templates: put the code into the **Confirm signup** and **Reset password** emails, e.g.
   `<p>Your RideShare code is <strong>{{ .Token }}</strong></p>`. (The default templates only contain a link.)
3. Authentication → Sign In / Providers → **Email**: keep **Confirm email** on.

## 5. Roles

`rider` and `driver` are chosen during onboarding and stored by RideShare. `admin` is a role in the token: edit the
user in Authentication → Users and set **App Metadata** to `{"roles": ["admin"]}`. The API reads
`app_metadata.roles`, which only the dashboard or a server can write. `user_metadata` is editable by the user, so it
is never trusted for roles (a test proves it).

## 6. Run it

In `backend/.env` (never committed):

```env
AUTH_PROVIDER=supabase
SUPABASE_URL=https://YOUR-PROJECT.supabase.co
SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
```

`npm run dev` now prints `Sign-in: Supabase (...)`. The admin console (`http://localhost:3002`) has an email and password
form; the account needs the `admin` role above. Admin sessions last as long as the access token (Supabase default 1 hour).

## How it fits together

| Step | Where |
|---|---|
| Sign up / log in / Google / reset | `frontend/src/pages/auth/SupabaseSignIn.jsx`, `frontend/src/api/auth.js` (supabase-js, session kept per browser tab) |
| Token check, roles | `backend/src/services/auth/jwt.ts` (ES256/RS256 via JWKS, issuer, audience `authenticated`) |
| Account creation from a token | `backend/src/services/auth/service.ts` (`/auth/v1/user`; links by **confirmed** email only) |
| Admin password sign-in | `backend/src/services/auth/supabase.ts`, `backend/src/admin/server.ts` |
| Tests | `backend/tests/deploy/supabase-login.test.ts` (real server, stub Supabase) |
