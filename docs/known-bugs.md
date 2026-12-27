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

### 5. TLS to the database is not verified by default
- **Where:** `src/db/index.ts:69`. `rejectUnauthorized` follows `DATABASE_SSL_VERIFY`, which defaults to false.
- **Why it is a bug:** The connection is encrypted but does not check who is on the other end. Someone on the network path could impersonate the database and read the traffic, including the password.
- **Status:** Verified from the code and my earlier notes. I chose this default so the pooler's certificate would not block local runs. It should be on for production.
- **Fix direction:** Download Supabase's CA certificate, pass it as `ssl.ca`, and default to verify in production.

## Minor

### 6. Test schemas leak when a test run is killed
- `npm run test:postgres` drops its `test_*` schemas at the end. Runs that were killed mid-way left schemas behind. The next run found and dropped 9 of them (`scripts/drop-test-schemas.ts`).
- **Fix direction:** Run the drop script at the start as well as the end, or add a timeout around the test step.

### 7. ~~`docs/decision.md` has stale wording~~ FIXED 2026-12-27
- Decision 107 still says the tests run with `--test-isolation=none`. That flag deadlocks, and `npm test` now uses `--test-concurrency=1`.
- Decision 133 still says Postgres is the "next stage, not done". Round 11 supersedes it.

### 8. Slow-request warnings are logged on successful calls
- `src/api/core/request-log.ts:6`. Any request over 500 ms is logged at `warn`, even a 200 or 304. On Supabase from India most requests cross that line, so the logs fill with false warnings.
- **Fix direction:** Raise the threshold for database-backed routes, or log them at `info`.

### 9. Timestamps are text, not real timestamps
- Times are stored as `TEXT` in `YYYY-MM-DD HH:MM:SS` UTC, and a custom SQL `datetime()` function imitates SQLite. This works, but there is no time-zone checking, comparisons depend on string order, and Supabase's table editor shows plain text.
- **Fix direction:** Migrate to `timestamptz` in a later migration. This is a big change, so leave it until after the first deploy.

### 10. The test suite is slow
- `npm run check` takes about 3.5 minutes because there is one process per test file, run one after another. The database template copy saves 7 seconds per spawned server, but the shared ports force serial runs.
- **Fix direction:** Give each test file its own port range so files can run two or three at a time.

## Also on your list (not code bugs)
- Rotate the Google OAuth client secret. It was exposed earlier.
- Confirm that `AUTH_PROVIDER=supabase` is in `backend/.env`.
- Check that custom SMTP works in Supabase, so the emailed codes send.
- Decide whether to keep the Auth0 code or remove it.
- The Docker CI step has never run.
