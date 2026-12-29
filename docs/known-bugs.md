# Known bugs: 5 major, 5 minor

Written 2026-12-26 after the Postgres migration. Each entry says what you will see, where to look, and how sure I am. **Verified** means I saw it happen or read the exact line. **Suspected** means it is a hypothesis to test.

## Major

### 1. ~~The admin "Driver approved" message sometimes goes missing (Supabase only)~~ FIXED 2026-12-27
- **Cause:** express-session sends a redirect's headers before its session write has finished. A client that follows the redirect at once reads the old session, so the flash message is not there yet. A database a network away (Supabase, about 100 ms per write) makes the gap real; PGlite (about 1 ms) hid it. The sign-in code already called `session.save()` first, but the flash redirects did not.
- **Fix:** the `flash` middleware in `src/shared/security.ts` now wraps `res.redirect` so the session is saved before the redirect goes out.
- **Test:** `tests/unit/flash-redirect.test.ts` uses a session store that takes 150 ms per write. I checked that it fails without the fix and passes with it.
- **Left over:** the page that consumes the flash (the GET after the redirect) has the same gap in reverse. A very fast second click can show the message twice. That is minor and I did not change it.

### 2. ~~The connection hook swallows errors and can crash the server~~ FIXED 2026-12-27
- **Fix:** `src/db/index.ts` now uses a small `Client` subclass that awaits `SET search_path` before the pool hands the connection out. A failure is reported as a connection error instead of an unhandled rejection. The `pg` deprecation warning is gone from the Supabase run.

### 3. ~~Uploaded KYC documents are stored on local disk~~ FIXED 2026-12-27 (needs your two steps to go live)
- **Fix:** a `DocumentStore` interface in `src/services/storage/` with a disk store (default) and a Supabase Storage store. Set `DOCUMENT_STORAGE=supabase` and `SUPABASE_SECRET_KEY` on Render (steps in `docs/deploy.md`). The bucket is created private on first use.
- **Tests:** `tests/unit/storage.test.ts` runs the same checks on both stores; the Supabase one runs against a stand-in for Storage's REST API. **Not yet tried against the real Supabase Storage**, because that needs your secret key.
- **Bonus fix:** all three documents are now checked before any is stored, so a bad third file no longer leaves the first two behind.

### 4. ~~The Supabase free project pauses itself, and nothing wakes it~~ FIXED 2026-12-27 (needs one setting from you)
- **Fix:** `.github/workflows/keepalive.yml` calls `/api/v1/health` every Tuesday and Friday. Supabase's rule is "low database activity over 7 days", and `/health` runs a query, so it counts. Add the repository variable `KEEPALIVE_URL` to switch it on (until then it does nothing).
- **Checked:** the shell step against a stand-in server: healthy exits 0, unset exits 0 with a notice, database-down exits 22 (a failed run).

### 5. ~~TLS to the database is not verified by default~~ FIXED 2026-12-27 (one check left for you)
- **Fix:** `src/db/ssl.ts` decides how to connect. A remote database's certificate is now checked by default, and Supabase's root certificate (`backend/certs/supabase-root-2021-ca.crt`) is trusted in addition to Node's own list. `DATABASE_SSL_VERIFY=false` opts out.
- **Tests:** real TLS handshakes against throwaway authorities: the trusted authority is accepted; a stranger, an authority Node doesn't know, and the wrong host name are refused. Against your real Supabase, a connection with verification on works, and without the pinned root it is refused ("self-signed certificate in certificate chain").
- **Your check:** I took the root out of the live connection, so confirm it is the real one by comparing its fingerprint with Supabase's own download (see `docs/deploy.md`). Expires April 2031.

## Minor

### 6. ~~Test schemas leak when a test run is killed~~ FIXED 2026-12-27
- `npm run test:postgres` now drops leftover `test_*` schemas before it starts, as well as after it finishes.

### 7. ~~`docs/decision.md` has stale wording~~ FIXED 2026-12-27
- Decision 107 still says the tests run with `--test-isolation=none`. That flag deadlocks, and `npm test` now uses `--test-concurrency=1`.
- Decision 133 still says Postgres is the "next stage, not done". Round 11 supersedes it.

### 8. ~~Slow-request warnings are logged on successful calls~~ FIXED 2026-12-27
- `src/api/core/request-log.ts`: only failures (4xx as `warn`, 5xx as `error`) are warnings now. A slow success is logged at `info`, and "slow" starts at one second instead of half a second, since a database on another continent answers in a few hundred milliseconds.

### 9. Timestamps are text, not real timestamps
- Times are stored as `TEXT` in `YYYY-MM-DD HH:MM:SS` UTC, and a custom SQL `datetime()` function imitates SQLite. This works, but there is no time-zone checking, comparisons depend on string order, and Supabase's table editor shows plain text.
- **Fix direction:** Migrate to `timestamptz` in a later migration. This is a big change, so leave it until after the first deploy.

### 10. The test suite is slow
- `npm run check` takes about 3.5 minutes because there is one process per test file, run one after another. The database template copy saves 7 seconds per spawned server, but the shared ports force serial runs.
- **Fix direction:** Give each test file its own port range so files can run two or three at a time.

## Found while fixing the list

### Fixed

- **F1. Double-tap booking race (FIXED 2026-12-26).** The idempotency key was claimed only after a database round trip, so five simultaneous taps all booked. `src/api/core/idempotency.ts` now claims it first. Found by the first Supabase test run, which PGlite could not show.
- **F2. "Transaction is closed" errors (FIXED 2026-12-26).** Timers started inside a transaction kept using it after it ended. `src/db/index.ts` now marks a finished transaction and sends such queries to the pool.
- **F3. Test runner deadlock (FIXED 2026-12-26).** `--test-isolation=none` hangs on this Node version, so `npm test` runs one process per file.
- **F4. A bad third upload left files behind (FIXED 2026-12-27).** All three documents are checked before any is stored.
- **F5. Stored photos carried camera data, including the GPS position of the driver's home (FIXED 2026-12-27).** Photos are stripped when shrunk for storage.
- **F6. My first blur check measured nothing (FIXED 2026-12-27).** sharp's `stats()` ignores the filter and reads the original pixels. The sharpness score is now computed from the filtered pixels, and a test shows blur lowering it.

### Open (new)

- **N1. The blur threshold was tuned on synthetic images only.** `BLUR_THRESHOLD` in `src/services/documents/checks/image-quality.ts`. Real phone photos will differ; expect some false flags (which only ask an admin to look). Needs a few real photos.
- **N2. Compression size is unverified on real photos.** A synthetic image went from 2.1 MB to 13 KB; real ones will be larger. Check legibility with your own photos and adjust `DOCUMENT_IMAGE_QUALITY`.
- **N3. `sharp` is untested in Docker, and its memory use on Render's 512 MB is untested.** Documents are processed one at a time to keep it low. The Docker CI step has never run.
- **N4. The Supabase Storage store has never run against the real service.** It is tested against a stand-in. Needs `SUPABASE_SECRET_KEY` and one real upload.
- **N5. The flash message can show twice on a very fast second click.** The page that shows it clears it from the session after sending; the same gap as bug 1, in reverse.
- **N6. ~~Files were stored before the application was accepted~~ FIXED 2026-12-27.** `drivers.canSubmit` makes the same refusals as `submit` (expired papers, already approved) and runs before any file is shrunk or stored.
- **N7. Documents uploaded before the checks existed have no results.** The admin page says "No automatic checks were run".

## Also on your list (not code bugs)
- Rotate the Google OAuth client secret. It was exposed earlier.
- Confirm that `AUTH_PROVIDER=supabase` is in `backend/.env`.
- Check that custom SMTP works in Supabase, so the emailed codes send.
- Decide whether to keep the Auth0 code or remove it.
- The Docker CI step has never run.
