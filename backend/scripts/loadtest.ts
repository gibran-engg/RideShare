/**
 * Load test: `npm run loadtest` (add `-- --seconds 5` for longer runs, `-- --quick` for a fast pass).
 *
 * Answers "how much can one instance take, and what gives out first?" before anyone has to guess:
 *   1. Starts its own copy of the server (single-host mode, demo data, a throwaway database) so it
 *      never touches your real data or a running dev server.
 *   2. Signs in as the demo rider and driver, then hits the read endpoints with 1, 10, 50 and 200
 *      requests in flight, and reports requests per second and latency (p50 / p95 / p99).
 *   3. Measures how fast the database itself takes writes (driver positions, new rides), in this process.
 *
 * The load generator and the server share this one machine, so absolute numbers are a floor; what matters
 * is the shape: where throughput stops growing and latency starts to climb.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { demoSignIn } from "./lib/demo-signin.ts";

const args = process.argv.slice(2);
const quick = args.includes("--quick");
const secondsArg = args.indexOf("--seconds");
const SECONDS = quick ? 1.5 : secondsArg >= 0 ? Number(args[secondsArg + 1]) || 3 : 3;
const LEVELS = quick ? [1, 20, 100] : [1, 10, 50, 200];
// A step is "healthy" while the slowest 1 in 20 requests answers within this long.
const P95_BUDGET_MS = 100;

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "rideshare-load-"));

/** Settings for a server that talks to nothing outside this machine and uses the test sign-in. */
function environment(port: number, database: string): NodeJS.ProcessEnv {
    return {
        ...process.env,
        NODE_ENV: "development",
        DEMO_MODE: "true",
        PUBLIC_URL: `http://127.0.0.1:${port}`,
        API_PORT: String(port),
        DEV_HOST: "127.0.0.1",
        DATABASE_URL: "",
        DATABASE_PATH: database,
        UPLOAD_DIR: path.join(workDir, "uploads"),
        SESSION_SECRET: "load-test",
        PAYMENT_WEBHOOK_SECRET: "load-test",
        // The per-IP ceiling is a protection, not what is being measured.
        RATE_LIMIT_PER_MINUTE: "100000000",
        AUTH_PROVIDER: "",
        SUPABASE_URL: "",
        SUPABASE_PUBLISHABLE_KEY: "",
        DOCUMENT_STORAGE: "",
        SUPABASE_SECRET_KEY: "",
        AUTH0_DOMAIN: "",
        AUTH0_AUDIENCE: "",
        AUTH0_APP_CLIENT_ID: "",
        AUTH0_ADMIN_CLIENT_ID: "",
        AUTH0_ADMIN_CLIENT_SECRET: "",
        OLA_MAPS_API_KEY: "",
        OSRM_URL: "http://127.0.0.1:9",
        NOMINATIM_URL: "http://127.0.0.1:9"
    };
}

function freePort(): Promise<number> {
    return new Promise((resolve, reject) => {
        const probe = net.createServer();
        probe.once("error", reject);
        probe.listen(0, "127.0.0.1", () => {
            const { port } = probe.address() as net.AddressInfo;
            probe.close(() => resolve(port));
        });
    });
}

// ---------------------------------------------------------------- part 1: HTTP

interface Scenario {
    name: string;
    what: string;
    path: string;
    token?: string;
}

interface Step {
    concurrency: number;
    requests: number;
    errors: number;
    perSecond: number;
    p50: number;
    p95: number;
    p99: number;
}

function percentile(sorted: number[], fraction: number): number {
    if (!sorted.length) return 0;
    return sorted[Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1)]!;
}

async function hammer(origin: string, scenario: Scenario, concurrency: number): Promise<Step> {
    const url = `${origin}${scenario.path}`;
    const headers: Record<string, string> = scenario.token ? { authorization: `Bearer ${scenario.token}` } : {};
    const latencies: number[] = [];
    let errors = 0;
    const deadline = performance.now() + SECONDS * 1000;
    const started = performance.now();

    await Promise.all(
        Array.from({ length: concurrency }, async () => {
            while (performance.now() < deadline) {
                const t0 = performance.now();
                try {
                    const res = await fetch(url, { headers });
                    await res.arrayBuffer();
                    if (!res.ok) errors += 1;
                } catch {
                    errors += 1;
                }
                latencies.push(performance.now() - t0);
            }
        })
    );

    const elapsed = (performance.now() - started) / 1000;
    latencies.sort((a, b) => a - b);
    return {
        concurrency,
        requests: latencies.length,
        errors,
        perSecond: Math.round(latencies.length / elapsed),
        p50: percentile(latencies, 0.5),
        p95: percentile(latencies, 0.95),
        p99: percentile(latencies, 0.99)
    };
}

const ms = (value: number) => (value < 10 ? value.toFixed(1) : Math.round(value).toString());

function report(scenario: Scenario, steps: Step[]): void {
    console.log(`\n${scenario.name}: ${scenario.what}   (${scenario.path})`);
    console.log("  in flight   req/s    p50 ms   p95 ms   p99 ms   errors");
    for (const step of steps) {
        console.log(
            `  ${String(step.concurrency).padStart(9)} ${String(step.perSecond).padStart(7)} ${ms(step.p50).padStart(9)} ${ms(step.p95).padStart(8)} ${ms(step.p99).padStart(8)} ${String(step.errors).padStart(8)}`
        );
    }
    const best = steps.reduce((a, b) => (b.perSecond > a.perSecond ? b : a));
    const over = steps.find((step) => step.p95 > P95_BUDGET_MS);
    console.log(
        `  -> peak ${best.perSecond} req/s at ${best.concurrency} in flight; ` +
            (over
                ? `p95 passes ${P95_BUDGET_MS} ms at ${over.concurrency} in flight (${ms(over.p95)} ms).`
                : `p95 stays under ${P95_BUDGET_MS} ms at every level tried.`)
    );
}

async function httpPart(): Promise<void> {
    const port = await freePort();
    const origin = `http://127.0.0.1:${port}`;
    const server = spawn("node", ["--disable-warning=ExperimentalWarning", "src/server.ts"], {
        cwd: path.join(import.meta.dirname, ".."),
        env: environment(port, path.join(workDir, "http")),
        stdio: ["ignore", "pipe", "pipe"]
    });
    let log = "";
    server.stdout.on("data", (chunk) => (log += chunk));
    server.stderr.on("data", (chunk) => (log += chunk));
    const exited = new Promise<number | null>((resolve) => server.once("exit", resolve));

    try {
        for (let i = 0; ; i++) {
            if (i > 100) throw new Error(`The server did not start:\n${log}`);
            try {
                if ((await fetch(`${origin}/api/v1/health/ready`)).ok) break;
            } catch {
                // Not listening yet.
            }
            await new Promise((resolve) => setTimeout(resolve, 200));
        }

        const rider = await demoSignIn(origin, "rider@example.test");
        const driver = await demoSignIn(origin, "driver@example.test");
        const scenarios: Scenario[] = [
            { name: "health", what: "no auth, no database: the floor for Node + Express", path: "/api/v1/health" },
            { name: "config", what: "public settings, a little computing", path: "/api/v1/config" },
            { name: "me", what: "verify the JWT, load the account", path: "/api/v1/me", token: rider },
            { name: "history", what: "rider's trip history, indexed query + JSON", path: "/api/v1/me/rides?limit=20", token: rider },
            { name: "requests", what: "driver's open-request list (dispatch query)", path: "/api/v1/driver/requests", token: driver }
        ];

        console.log(
            `Server: ${origin} (own process, throwaway database). ${SECONDS}s per level, ${LEVELS.join(" / ")} requests in flight.`
        );
        for (const scenario of scenarios) {
            // Warm up (JIT, connection pool) so the first level isn't measured cold.
            await hammer(origin, scenario, 5);
            const steps: Step[] = [];
            for (const level of LEVELS) steps.push(await hammer(origin, scenario, level));
            report(scenario, steps);
        }
    } finally {
        server.kill();
        await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 5000))]);
    }
}

// ---------------------------------------------------------------- part 2: database writes

async function writePart(): Promise<void> {
    // Settings must be in place before the app's modules read them.
    Object.assign(process.env, environment(0, path.join(workDir, "writes")));
    const [{ seed }, db, driversService, ridesRepo, usersService] = await Promise.all([
        import("../src/dev/seed.ts"),
        import("../src/db/index.ts"),
        import("../src/services/drivers/service.ts"),
        import("../src/services/rides/repository.ts"),
        import("../src/services/users/service.ts")
    ]);
    await seed({ quiet: true });
    const driver = (await usersService.getByEmail("driver@example.test"))!;
    const rider = (await usersService.getByEmail("rider@example.test"))!;

    const time = async (count: number, work: (i: number) => Promise<unknown>): Promise<number> => {
        const t0 = performance.now();
        for (let i = 0; i < count; i++) await work(i);
        return Math.round(count / ((performance.now() - t0) / 1000));
    };

    const positions = await time(5_000, (i) =>
        driversService.setLocation(driver.id, { lat: 19.07 + (i % 100) / 10000, lng: 72.87 + (i % 100) / 10000 })
    );
    const trip = {
        riderId: rider.id,
        pickup: { lat: 19.0863, lng: 72.9081, name: "Ghatkopar Station" },
        drop: { lat: 19.1176, lng: 72.906, name: "Powai" },
        vehicleType: "car" as const,
        distanceKm: 4.7,
        durationMin: 12,
        fare: 224,
        pricingSegment: "normal" as const,
        fareMultiplier: 1,
        fareBase: 50,
        fareDistance: 75,
        fareTime: 24,
        routeGeometry: [] as [number, number][],
        paymentMethod: "cash" as const
    };
    // A rider may only have one live ride, so each one is cancelled straight away, inside the same transaction.
    const rides = await time(1_000, () =>
        db.transaction(async () => {
            const id = await ridesRepo.insert(trip);
            await db.run("UPDATE rides SET status = 'cancelled' WHERE id = ?", id);
        })
    );

    console.log("\nDatabase writes (PGlite, in this process; every call is its own committed transaction)");
    console.log(`  driver position updates : ${positions.toLocaleString()} per second`);
    console.log(`  new rides               : ${rides.toLocaleString()} per second`);
    console.log(
        `  -> a driver reports a position every 8 seconds (DriverHome.jsx) and a ride takes minutes, so ${positions.toLocaleString()} writes/s is roughly ` +
            `${Math.round(positions * 8).toLocaleString()} drivers online at once, long before any other limit.`
    );
    await db.close();
}

try {
    await httpPart();
    await writePart();
} finally {
    fs.rmSync(workDir, { recursive: true, force: true });
}
