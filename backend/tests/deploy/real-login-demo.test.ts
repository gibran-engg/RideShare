import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { pgFromTemplate, queryFolder } from "../helpers/pg.ts";
import test from "node:test";
import assert from "node:assert/strict";

/**
 * The public demo with REAL sign-in: DEMO_MODE=true plus DEMO_REAL_LOGIN=true and the Auth0 settings. Anyone can
 * sign up in the tenant, so the demo must (a) send people to Auth0 rather than the test picker, (b) keep the test
 * sign-in door shut, (c) keep working when real people have accounts in its database, and (d) fall back to the picker,
 * not break, when the Auth0 settings are missing. Each case is a real server process (configuration is read once).
 */

const AUTH0 = {
    AUTH0_DOMAIN: "rideshare-test.us.auth0.com",
    AUTH0_AUDIENCE: "https://api.rideshare.local",
    AUTH0_APP_CLIENT_ID: "test-app-client-id",
    AUTH0_ADMIN_CLIENT_ID: "test-admin-client-id",
    AUTH0_ADMIN_CLIENT_SECRET: "test-admin-client-secret"
};

const children: ChildProcess[] = [];
const dirs: string[] = [];

interface Booted {
    origin: string;
    dir: string;
    db: string;
    child: ChildProcess;
}

async function boot(
    port: number,
    extra: Record<string, string>,
    { dir = fs.mkdtempSync(path.join(os.tmpdir(), "rideshare-real-")) } = {}
): Promise<Booted> {
    if (!dirs.includes(dir)) dirs.push(dir);
    const origin = `http://127.0.0.1:${port}`;
    const dist = path.join(dir, "dist");
    fs.mkdirSync(dist, { recursive: true });
    fs.writeFileSync(path.join(dist, "index.html"), '<!doctype html><title>RideShare</title><div id="root"></div>');
    const db = path.join(dir, "pg");
    let output = "";
    const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "src/server.ts"], {
        cwd: path.join(import.meta.dirname, "..", ".."),
        env: {
            ...process.env,
            NODE_ENV: "production",
            DEMO_MODE: "true",
            PUBLIC_URL: origin,
            PORT: String(port),
            SESSION_SECRET: "test-secret",
            PAYMENT_WEBHOOK_SECRET: "test-webhook-secret",
            DATABASE_URL: "",
            DATABASE_PATH: pgFromTemplate(db),
            UPLOAD_DIR: path.join(dir, "uploads"),
            WEB_DIST: dist,
            // Start from a clean slate whatever is in the developer's own .env.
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
            DEMO_REAL_LOGIN: "",
            DEMO_RIDER_EMAIL: "",
            DEMO_DRIVER_EMAIL: "",
            DEMO_ACCOUNT_HINT: "",
            API_PORT: "",
            ADMIN_APP_URL: "",
            MOCK_OAUTH_URL: "",
            API_URL: "",
            WEB_URL: "",
            ...extra
        },
        stdio: ["ignore", "pipe", "pipe"]
    });
    children.push(child);
    child.stdout!.on("data", (chunk) => (output += chunk));
    child.stderr!.on("data", (chunk) => (output += chunk));
    for (let attempt = 0; attempt < 600; attempt++) {
        if (child.exitCode !== null) throw new Error(`Server exited early:\n${output}`);
        try {
            if ((await fetch(`${origin}/api/v1/health`)).ok) return { origin, dir, db, child };
        } catch {
            // Not listening yet.
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`Server did not start:\n${output}`);
}

async function stop(child: ChildProcess): Promise<void> {
    // A child that was killed has no exit code, only a signal: don't wait for an exit that already happened.
    if (child.exitCode === null && child.signalCode === null) {
        const exited = new Promise((resolve) => child.once("exit", resolve));
        child.kill();
        await exited;
    }
}

test.after(async () => {
    for (const child of children) await stop(child);
    for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const configOf = async (origin: string) => (await (await fetch(`${origin}/api/v1/config`)).json()) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

test("with DEMO_REAL_LOGIN the demo signs in through Auth0, shows the hint, and keeps the test door shut", async () => {
    const server = await boot(4715, { ...AUTH0, DEMO_REAL_LOGIN: "true", DEMO_ACCOUNT_HINT: "Demo rider: rider@rideshare.test" });
    const config = await configOf(server.origin);
    assert.equal(config.demoMode, true);
    assert.equal(config.auth.provider, "auth0");
    assert.equal(config.auth.issuer, "https://rideshare-test.us.auth0.com/");
    assert.equal(config.auth.clientId, "test-app-client-id");
    assert.equal(config.demoHint, "Demo rider: rider@rideshare.test");

    // Nobody can pick an identity from the test sign-in: it isn't mounted (the web app's catch-all page answers instead).
    for (const route of ["/oauth/jwks", "/oauth/authorize", "/oauth/.well-known/openid-configuration"]) {
        const res = await fetch(`${server.origin}${route}`);
        assert.doesNotMatch(res.headers.get("content-type") ?? "", /json/, route);
        assert.doesNotMatch(await res.text(), /"keys"|authorization_endpoint|Choose a test account/, route);
    }
    // The admin site offers Auth0, not the dev sign-in.
    const login = await (await fetch(`${server.origin}/admin/login`)).text();
    assert.doesNotMatch(login, /Dev sign-in/);
    assert.match(login, /Auth0/);
    // A token that did not come from the tenant is refused.
    const forged = await fetch(`${server.origin}/api/v1/me`, {
        headers: { authorization: "Bearer eyJhbGciOiJub25lIn0.eyJzdWIiOiJhZG1pbiJ9." }
    });
    assert.equal(forged.status, 401);
});

test("the seeded demo rider and driver can take the emails of the Auth0 demo accounts", async () => {
    const server = await boot(4716, {
        ...AUTH0,
        DEMO_REAL_LOGIN: "true",
        DEMO_RIDER_EMAIL: "Rider@RideShare.test",
        DEMO_DRIVER_EMAIL: "driver@rideshare.test"
    });
    // The database belongs to one process at a time: stop the server, then look inside.
    await stop(server.child);
    const emails = queryFolder(server.db, "SELECT email FROM users ORDER BY id").map((row) => String(row.email));
    assert.ok(emails.includes("rider@rideshare.test"), `emails: ${emails}`);
    assert.ok(emails.includes("driver@rideshare.test"));
    assert.ok(!emails.includes("rider@example.test") && !emails.includes("driver@example.test"));
    // Signing in as them lands in a populated account: past rides, an approved driver.
    const rides = Number(queryFolder(server.db, "SELECT COUNT(*) AS n FROM rides")[0]!.n);
    assert.ok(rides > 0, "demo rides were seeded for them");
    const approved = queryFolder(
        server.db,
        "SELECT d.verification_status AS s FROM drivers d JOIN users u ON u.id = d.user_id WHERE u.email = 'driver@rideshare.test'"
    )[0]!;
    assert.equal(approved.s, "approved");
});

test("people who signed up through Auth0 don't stop the demo from restarting", async () => {
    const first = await boot(4717, { ...AUTH0, DEMO_REAL_LOGIN: "true" });
    await stop(first.child);
    queryFolder(first.db, "INSERT INTO users (email, name, role) VALUES ('interviewer@gmail.com', 'An Interviewer', 'rider')");

    // Same database, now holding a real sign-up: it must come back up (the test sign-in guard doesn't apply here).
    const again = await boot(4718, { ...AUTH0, DEMO_REAL_LOGIN: "true" }, { dir: first.dir });
    assert.equal((await fetch(`${again.origin}/api/v1/health/ready`)).status, 200);
});

test("DEMO_REAL_LOGIN without Auth0 settings falls back to the test sign-in instead of breaking", async () => {
    const server = await boot(4719, { DEMO_REAL_LOGIN: "true" });
    const config = await configOf(server.origin);
    assert.equal(config.auth.provider, "mock");
    const jwks = (await (await fetch(`${server.origin}/oauth/jwks`)).json()) as { keys: unknown[] };
    assert.ok(jwks.keys.length > 0, "the test sign-in is serving its keys");
});
