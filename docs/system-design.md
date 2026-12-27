# System design

How RideShare is put together, what happens when a part fails, how far one server goes, and what it would take to go further. Written after working through the 11 lessons of ["Give Me 16 Minutes, I'll Give You 1000+ Hours of System Design Knowledge"](https://youtu.be/v3yiCJl77U8) (Eric Tech, a summary of Kleppmann's *Designing Data-Intensive Applications*) and checking each one against this code. [`decision.md`](decision.md) says *why* each choice was made; this page says what the choices add up to.

## 1. The one picture

```mermaid
flowchart LR
    subgraph Browser
        W[Web app<br/>React + Vite]
        A[Admin site<br/>server-rendered]
    end
    subgraph "One Node process (src/server.ts)"
        API[REST API<br/>/api/v1]
        WS[Live updates<br/>/ws]
        SW[Sweeper<br/>every 15 s]
        ADM[Admin routes<br/>/admin]
        OA[Demo sign-in<br/>/oauth]
    end
    DB[(Postgres<br/>Supabase, or PGlite locally)]
    AUTH0[Auth0<br/>JWT issuer]
    MAPS[Ola Maps / OSRM<br/>routes, places]
    W -->|HTTPS + JWT| API
    W <-->|WebSocket: "refresh"| WS
    A --> ADM
    W -. sign in .-> AUTH0
    API --> DB
    WS --> DB
    ADM --> DB
    SW --> DB
    SW -->|VACUUM INTO| BK
    API --> MAPS
    API -->|verify JWT via JWKS| AUTH0
```

The same three things as every system: a user sends a request, an app server handles it, a database stores the answer. Everything else is added for a reason listed below. [`architecture/C1.drawio`](architecture/C1.drawio.png) is the formal C4 view.

## 2. Reliable, scalable, maintainable

Every design call helps one of these and costs another. Here are the ones that decided the shape of this project.

| Decision | Helps | Costs |
|---|---|---|
| One app process, Postgres underneath (hosted Supabase, or PGlite inside the process for development and the demo) | Maintainable (managed database, backups and point-in-time recovery are the host's job), reliable (data outlives the app's disk) | A network hop to the database; the app is still one process ([section 5](#5-what-stops-it-running-on-two-servers)) |
| Server computes the fare; app only holds a quote id | Reliable (no tampering) | Scalable: quotes live in memory ([section 5](#5-what-stops-it-running-on-two-servers)) |
| Ride lifecycle as a state machine with an optimistic lock | Reliable (illegal moves and double accepts impossible) | A little code; a lost race returns 409 and the client retries |
| `Idempotency-Key` on booking and checkout | Reliable (a double tap never books twice) | A stored response per key for 24 h |
| Live updates push "refresh", the app re-fetches | Maintainable (one message type) | More requests than pushing the data; fine at this size |
| Routes → services → repositories, SQL only in repositories | Maintainable (the SQLite-to-Postgres move touched the repositories and what awaited them, not the routes' logic) | A few more files |
| TypeScript, zod on every endpoint, OpenAPI generated from the same schemas | Maintainable, for people and for AI agents working in the code | Build-time strictness |

## 3. Why it breaks, and what happens when it does

The video's three causes: hardware, software, people (and, now, AI-written code that looks right and isn't).

| What fails | What happens | What limits the damage |
|---|---|---|
| **The server process dies or restarts** | In-flight requests fail; live sockets reconnect; quotes held in memory are lost (a rider re-requests the estimate); mock checkout sessions are lost. Rides, payments and OTP state are in the database and survive. | Graceful shutdown on `SIGTERM` finishes in-flight requests and closes the database. The platform restarts the container; `/health` is its check. |
| **A driver's phone dies or loses signal mid-ride-offer** | No position for 2 minutes: the sweeper takes the driver offline and puts their accepted ride back in the queue (a trip already in progress is left alone). | `services/dispatch`, tested in `tests/services/dispatch.test.ts`. |
| **Nobody takes a request** | Cancelled after 5 minutes with "No drivers available", no fee, so the rider can try again. | Same sweeper. |
| **The sweeper stops** (a bug, a wedged event loop) | Stuck requests and ghost cabs would pile up silently. | The sweeper writes a heartbeat every sweep; `/api/v1/health/ready` goes 503 and the admin System health card says so within a minute. |
| **Two people do the same thing at once** (five drivers accept one ride, a double tap, a payment webhook delivered twice) | Exactly one wins; the rest get a clear 409 or the saved response. | Optimistic lock on `rides.version`, per-user idempotency, `UNIQUE` payment per ride, idempotent webhook handling. `tests/api/concurrency.test.ts` fires these for real. **It found a bug in the first version of the idempotency layer** (see below). |
| **The routing provider (Ola, OSRM) is down or slow** | The estimate falls back to a straight-line distance with a margin; the booking still works. | `services/places`, falls back Ola → OSRM → estimate. |
| **A migration goes wrong** | Existing data could be left half-changed. | Each migration is one transaction, and on a shared Postgres the runner takes an advisory lock so two starting processes take turns; `schema_migrations` records what ran. Back up first (Supabase keeps daily backups; see [`deploy.md`](deploy.md)). |
| **A bad deploy** | Broken screens or a broken API. | CI gates (types, lint, tests, audit), the container is built and smoke-tested in CI, `npm run smoke` after a deploy, rollback steps in [`deploy.md`](deploy.md). |
| **Someone deletes or corrupts data** | | Supabase keeps daily backups (and point-in-time recovery on paid plans); `pg_dump` takes one on demand. The app no longer makes its own backups. |
| **The app's disk is lost** | Uploaded documents (`data/uploads`) and, without `DATABASE_URL`, the local demo database. | The database lives on Supabase, so accounts, rides and payments survive. Uploads are on local disk by default; with `DOCUMENT_STORAGE=supabase` they live in a private Supabase Storage bucket and survive a restart (`src/services/storage/`). |
| **A person makes a config mistake** | The most common real-world cause. | Configuration is read in one place (`config.ts`); the demo refuses to start on a database with real accounts; production refuses to run the test sign-in without `DEMO_MODE`; the smoke test checks that headers and "docs hidden" survived. |

**The bug the concurrency tests found.** `Idempotency-Key` stored the first response, but a double tap sends the second request *before* the first one has finished, and booking spends a few hundred milliseconds looking up a route. Both requests passed the "have I seen this key?" check, and the second then got "you already have a ride in progress" instead of the first request's answer. With the route lookup made realistically slow, 4 of 5 taps failed. Fix: a request with a key that is already running waits for it and then receives its stored response. (The test only caught it once routing was slow like the real thing; with an instant fake router the requests never overlapped. That is the video's point about bugs that "only show up with real users at the same time".)

**A second bug, found while testing readiness.** The route wrapper overwrote any status a handler set, so the existing `/health` "degraded" 503 could never be sent. Fixed in `api/core/route.ts`.

## 4. How far one server goes

Measured with `npm run loadtest` on the development PC (Windows, Node 24; the load generator shares the machine, so real numbers would be somewhat better). Requests in flight means simultaneous requests, not users: a rider's phone makes a request every few seconds at most.

| Endpoint | 1 in flight | 50 in flight | 200 in flight | Where p95 passes 100 ms |
|---|---|---|---|---|
| `GET /health` (no database) | 571 req/s, p95 2 ms | 1,468 req/s, p95 58 ms | 1,736 req/s, p95 141 ms | 200 |
| `GET /config` | 480 req/s | 849 req/s, p95 68 ms | 855 req/s, p95 267 ms | 200 |
| `GET /me` (JWT + account) | 396 req/s | 843 req/s, p95 79 ms | 797 req/s, p95 534 ms | 200 |
| `GET /me/rides` (history) | 223 req/s | 343 req/s, p95 180 ms | 324 req/s, p95 734 ms | 50 |
| `GET /driver/requests` (dispatch) | 336 req/s | 627 req/s, p95 110 ms | 653 req/s, p95 333 ms | 50 |

How to read this:

- **No errors at any level**, up to 200 requests in flight. Past the peak, throughput stops growing and latency climbs: that is a single Node thread being full, which is the normal sign it is time to run more copies.
- **Read throughput is 300-850 requests per second per process.** If a screen refreshes every 5 seconds, that is on the order of 1,500-4,000 people looking at the app at once. A city's worth of drivers and riders would need more; a demo, a portfolio, or a pilot does not.
- **The slowest read is trip history (343 req/s)**: it joins three tables and builds a large JSON body. Expected, and cheap to improve if it ever matters (trim the payload).
- **Writes were measured on the old SQLite file** (about 216 driver positions and 235 new rides per second) and are **not re-measured for Postgres yet**. `npm run loadtest` now measures the local PGlite engine; against Supabase the number is set by the network round trip to the database (tens of milliseconds from India to Mumbai means a few dozen sequential writes per second per connection, many more across the pool), so expect a different shape: slower single writes, far more of them in parallel.

The SQLite durability question (`synchronous=FULL` or `NORMAL`) no longer exists: Postgres commits are durable by default and the host handles it.

**What to change at what size** (the video's "don't jump to level three for an app with 100 users"):

| Level | Trigger to move up | What changes |
|---|---|---|
| **1. One process (today)** | | |
| **2. Hosted Postgres, still one app process (done)** | Data must survive restarts (a real pilot); or writes need to exceed ~200/s; or the admin site needs to run as a separate service | The data layer became asynchronous and the SQL moved to Postgres (decision 106 and the Postgres round in [`decision.md`](decision.md)). Gives managed backups and point-in-time recovery; the admin site can now run as its own process against the same database. |
| **3. Two or more app processes behind a load balancer** | One process is at its CPU limit (p95 over budget at normal load) or one crash must not stop the service | Needs [section 5](#5-what-stops-it-running-on-two-servers) first. Add a Redis (or Postgres table) for shared quotes, rate limits and idempotency locks; use Postgres `LISTEN/NOTIFY` or Redis pub/sub so every instance tells its sockets to refresh. |
| **4. Read replicas, caching, a queue, sharding by city** | A single Postgres is the bottleneck, or SMS/email sends slow requests | A queue for slow work (SMS, receipts); a cache for hot reads such as nearby cabs; sharding only when one database cannot hold the data. |

## 5. What stops it running on two servers

None of these is a bug today; they are the exact places that would misbehave the day a second instance starts, found by reading the code. Fixing them is the work of level 3 above, and not before.

| Where | Why it is per-process | What breaks with two |
|---|---|---|
| `rides/service.ts` `quotes` map | Held in memory | An estimate from instance A is unknown to B: the rider is re-priced at booking |
| `shared/security.ts` `rateLimit` | In-memory counters | The limit is per instance, so N instances allow N times as much |
| `api/core/idempotency.ts` `running` | In-memory lock | Two instances can both run a double-tapped booking (the active-ride check in the database still stops a second ride) |
| `payments/gateway.ts` `MockGateway` sessions | In-memory (mock only) | A checkout started on A can't be completed on B. A real provider (Razorpay, Stripe) keeps this on its side. |
| `shared/events.ts` event bus and `api/core/realtime.ts` | In-process events, plus a 10 s fingerprint poll | Changes made through instance A reach A's sockets instantly, B's only on the poll |
| `dispatch/service.ts` sweeper | A timer in every process | Safe (each change is version-checked) but duplicated work and duplicate log lines |
| `shared/metrics.ts` | In-memory counters | The System health card shows whichever instance wrote last |
| The local demo database (PGlite) | Files owned by one process | Only the no-`DATABASE_URL` demo is limited this way; with `DATABASE_URL` the database is shared and this row no longer applies. |

Already shared and fine: the admin site's sessions and the idempotency records are in the database.

## 6. Data and consistency

- **SQL, not NoSQL** (decision 106). "Count the joins": rides, payments, ratings, OTP attempts and chat all reference each other, and money must be exactly right.
- **Transactions.** `db.transaction` wraps every multi-step change in a Postgres transaction (calls inside it join it automatically, however deep or async); completing a ride and opening its payment commit together or not at all. `tests/api/concurrency.test.ts` checks two simultaneous completes open one payment.
- **Isolation by optimistic lock, and by the database.** A ride has a `version`; a status change succeeds only if nobody changed it since it was read. Two drivers accepting the same ride: one wins, the other gets `RIDE_UNAVAILABLE`. SQLite ran one writer at a time, so "one live ride per rider" and "one live ride per driver" were checked in code; with Postgres's concurrent writers they are enforced by partial unique indexes (`idx_rides_one_active_per_rider`, `idx_rides_one_active_per_driver`), and a violation becomes `ACTIVE_RIDE_EXISTS`.
- **Indexes, chosen from evidence.** `tests/unit/query-plans.test.ts` runs a whole ride through the services, records every SQL statement and asks Postgres for its plan (with sequential scans switched off, so a "Seq Scan" that remains means no index could serve the statement); any statement that reads a whole table fails the build unless it is on a short allow-list with a reason. It found three missing indexes (`otp_codes`, `notifications`, online drivers) and two redundant ones (`rides(rider_id)`, `rides(driver_id)`, already covered by the history indexes, so every ride write was updating them for nothing): migration 005. The video's trade-off, applied: an index makes reads faster and writes slower, so only add what a query plan asks for.
- **B-tree, write-ahead log.** Postgres is a B-tree database with a write-ahead log, the read-heavy design the video points to for an app people browse all day. Timestamps stay `TEXT` in `YYYY-MM-DD HH:MM:SS` UTC, and a small SQL function `datetime()` (migration 001) keeps the SQLite-style `datetime('now', '-5 minutes')` calls working unchanged.

## 7. What the video recommends that this project deliberately does not do

| Idea | Why not here |
|---|---|
| Microservices, gRPC / protobuf | "One big app is the right place to start." One team, one deploy. REST and JSON with a versioned `/api/v1` and an OpenAPI document is the default for a public API. |
| Kafka or another message queue | Nothing is slow enough to need one. The one slow-ish thing, sending an SMS, is a database insert today. A real SMS provider is the point to add a queue (or a small outbox table with a retry worker). |
| Redis cache | The database answers every query in a few milliseconds, and a cache is another thing that can be stale or down. Arrives with level 3. |
| Read replicas, sharding | Reads are not the limit (section 4). |
| Elasticsearch, time-series or column databases | Place search is Ola Maps' job; metrics are a few counters. If admin analytics ever slows the main database, that is when a column store earns its place. |
| Staged rollouts (5%, 20%, 50%) | One instance and no real users: there is no "5%". The equivalent here is the CI gates, the container smoke test, and rollback. |
| LSM trees / Cassandra | This app is read-heavy, not a firehose of writes. |

## 8. How to check all of this yourself

```bash
cd backend
npm test                 # includes concurrency, query-plan, readiness and smoke tests
npm run loadtest         # section 4 (add -- --quick for a fast pass)
npm run smoke -- http://127.0.0.1:3000
```
