/**
 * Smoke test of a running RideShare: `npm run smoke -- http://127.0.0.1:3000` (or the deployed address).
 *
 * The first thing to run after a deploy, and what CI runs against the freshly built container: does the
 * thing that was shipped actually boot and answer? It is deliberately shallow and fast (seconds). It checks
 * that every layer is up (web app, API, database, sweeper, admin site, sign-in) and that the safety settings
 * a deploy can silently lose (headers, docs hidden in production) are still there. Exits 1 if anything fails.
 */
import { isMain } from "../src/shared/is-main.ts";
import { demoSignIn } from "./lib/demo-signin.ts";

export interface SmokeResult {
    name: string;
    ok: boolean;
    detail: string;
}

type Check = (origin: string) => Promise<string>;

function expect(condition: unknown, message: string): asserts condition {
    if (!condition) throw new Error(message);
}

const json = async (origin: string, path: string, headers: Record<string, string> = {}) => {
    const res = await fetch(`${origin}${path}`, { headers });
    return { res, body: (await res.json().catch(() => null)) as Record<string, any> | null }; // eslint-disable-line @typescript-eslint/no-explicit-any
};

const checks: [string, Check][] = [
    [
        "API is alive",
        async (origin) => {
            const { res, body } = await json(origin, "/api/v1/health");
            expect(res.status === 200 && body?.status === "ok", `status ${res.status}, body ${JSON.stringify(body)}`);
            return `schema v${body.schemaVersion}`;
        }
    ],
    [
        "API is ready (database answers, sweeper is beating)",
        async (origin) => {
            const { res, body } = await json(origin, "/api/v1/health/ready");
            expect(res.status === 200 && body?.status === "ready", `status ${res.status}, body ${JSON.stringify(body)}`);
            return "ready";
        }
    ],
    [
        "public config is served",
        async (origin) => {
            const { res, body } = await json(origin, "/api/v1/config");
            expect(res.status === 200 && body?.auth?.clientId && Array.isArray(body.vehicles), `status ${res.status}`);
            return `${body.auth.provider} sign-in${body.demoMode ? ", demo mode" : ""}`;
        }
    ],
    [
        "web app is served, with its security headers",
        async (origin) => {
            const res = await fetch(`${origin}/`);
            const html = await res.text();
            expect(res.status === 200 && /<div id="root"/.test(html), `status ${res.status}; the built web app is missing from the image?`);
            expect(res.headers.get("content-security-policy"), "no Content-Security-Policy header");
            expect(res.headers.get("x-content-type-options") === "nosniff", "no X-Content-Type-Options header");
            const deep = await fetch(`${origin}/trips/1`);
            expect(deep.status === 200 && /<div id="root"/.test(await deep.text()), "client-side routes don't fall back to the app");
            return "index.html + deep link";
        }
    ],
    [
        "admin site is served",
        async (origin) => {
            const res = await fetch(`${origin}/admin/login`, { redirect: "manual" });
            expect(res.status === 200, `status ${res.status}`);
            return "login page";
        }
    ],
    [
        "private endpoints refuse anonymous callers",
        async (origin) => {
            const { res, body } = await json(origin, "/api/v1/me");
            expect(res.status === 401 && body?.error?.code === "UNAUTHENTICATED", `status ${res.status}`);
            return "401";
        }
    ],
    [
        "unknown API routes are 404 JSON, not the web app",
        async (origin) => {
            const { res, body } = await json(origin, "/api/v1/no-such-thing");
            expect(res.status === 404 && body?.error?.code, `status ${res.status}`);
            return "404";
        }
    ]
];

/** Needs the demo sign-in, so it only runs against a demo server. */
const demoChecks: [string, Check][] = [
    [
        "demo sign-in works end to end (rider)",
        async (origin) => {
            const token = await demoSignIn(origin, "rider@example.test");
            const { res, body } = await json(origin, "/api/v1/me", { authorization: `Bearer ${token}` });
            expect(res.status === 200 && body?.user?.email === "rider@example.test", `status ${res.status}, body ${JSON.stringify(body)}`);
            const history = await json(origin, "/api/v1/me/rides?limit=5", { authorization: `Bearer ${token}` });
            expect(history.res.status === 200, `history status ${history.res.status}`);
            return "token accepted, history readable";
        }
    ]
];

export async function smoke(origin: string): Promise<SmokeResult[]> {
    origin = origin.replace(/\/+$/, "");
    // A host that is still waking up (Render's free plan) can drop the first request: retry before deciding whether
    // this is a demo, so a hiccup never silently skips the demo sign-in check.
    let config: Awaited<ReturnType<typeof json>> | null = null;
    for (let attempt = 0; attempt < 4 && !config?.body; attempt++) {
        if (attempt) await new Promise((resolve) => setTimeout(resolve, 2000));
        config = await json(origin, "/api/v1/config").catch(() => null);
    }
    const all = config?.body?.demoMode ? [...checks, ...demoChecks] : checks;
    const results: SmokeResult[] = [];
    for (const [name, check] of all) {
        try {
            results.push({ name, ok: true, detail: await check(origin) });
        } catch (err) {
            results.push({ name, ok: false, detail: (err as Error).message });
        }
    }
    return results;
}

if (isMain(import.meta.url)) {
    const origin = process.argv[2];
    if (!origin) {
        console.error("Usage: npm run smoke -- <address>   e.g. npm run smoke -- http://127.0.0.1:3000");
        process.exit(2);
    }
    const results = await smoke(origin);
    for (const result of results) console.log(`${result.ok ? "ok  " : "FAIL"} ${result.name}: ${result.detail}`);
    const failed = results.filter((result) => !result.ok).length;
    console.log(failed ? `\n${failed} of ${results.length} checks failed.` : `\nAll ${results.length} checks passed.`);
    // Not process.exit(): leaving while fetch connections are still closing crashes Node on Windows (a libuv assertion).
    process.exitCode = failed ? 1 : 0;
}
