import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import test from "node:test";
import assert from "node:assert/strict";
import { pgFromTemplate } from "../helpers/pg.ts";

/**
 * The single-host server (src/server.ts), the way it runs when deployed: production mode, demo mode,
 * one public address. It runs as its own process because configuration is read once at start-up.
 */

const PORT = 4710;
const ORIGIN = `http://127.0.0.1:${PORT}`;
let child: ChildProcess | undefined;
let dir = "";
let output = "";

test.before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "rideshare-host-"));
    const dist = path.join(dir, "dist");
    fs.mkdirSync(path.join(dist, "assets"), { recursive: true });
    fs.writeFileSync(path.join(dist, "index.html"), "<!doctype html><title>RideShare web app</title>");
    fs.writeFileSync(path.join(dist, "assets", "app.js"), "console.log('app')");

    child = spawn(process.execPath, ["src/server.ts"], {
        cwd: path.join(import.meta.dirname, "..", ".."),
        env: {
            ...process.env,
            NODE_ENV: "production",
            DEMO_MODE: "true",
            PUBLIC_URL: ORIGIN,
            PORT: String(PORT),
            SESSION_SECRET: "test-secret",
            PAYMENT_WEBHOOK_SECRET: "test-webhook-secret",
            DATABASE_URL: "",
            DATABASE_PATH: pgFromTemplate(path.join(dir, "pg")),
            UPLOAD_DIR: path.join(dir, "uploads"),
            WEB_DIST: dist,
            // Demo mode uses the test sign-in even though .env has Auth0 settings (it must ignore them).
            AUTH_PROVIDER: "",
            SUPABASE_URL: "",
            SUPABASE_PUBLISHABLE_KEY: "",
            DOCUMENT_STORAGE: "",
            SUPABASE_SECRET_KEY: "",
            API_PORT: "",
            ADMIN_APP_URL: "",
            MOCK_OAUTH_URL: "",
            API_URL: "",
            WEB_URL: ""
        },
        stdio: ["ignore", "pipe", "pipe"]
    });
    child.stdout!.on("data", (chunk) => (output += chunk));
    child.stderr!.on("data", (chunk) => (output += chunk));

    for (let attempt = 0; attempt < 600; attempt++) {
        if (child.exitCode !== null) throw new Error(`Server exited early:\n${output}`);
        try {
            if ((await fetch(`${ORIGIN}/api/v1/health`)).ok) return;
        } catch {
            // Not listening yet.
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`Server did not start:\n${output}`);
});

test.after(async () => {
    if (child && child.exitCode === null) {
        const exited = new Promise((resolve) => child!.once("exit", resolve));
        child.kill();
        await exited;
    }
    // The database file is released once the server has exited (Windows won't delete it before).
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

test("serves the web app at the root and for its client-side routes", async () => {
    for (const route of ["/", "/home", "/track/some-share-token"]) {
        const res = await fetch(`${ORIGIN}${route}`);
        assert.equal(res.status, 200, route);
        assert.match(await res.text(), /RideShare web app/, route);
    }
    assert.match(await (await fetch(`${ORIGIN}/assets/app.js`)).text(), /console\.log/);
});

test("API paths are never answered with the web app", async () => {
    assert.equal(((await (await fetch(`${ORIGIN}/api/v1/health`)).json()) as { status: string }).status, "ok");
    const unauthenticated = await fetch(`${ORIGIN}/api/v1/rides`);
    assert.equal(unauthenticated.status, 401);
    assert.match(unauthenticated.headers.get("content-type") || "", /json/);
    const unknown = await fetch(`${ORIGIN}/api/v1/nope`);
    assert.equal(unknown.status, 404);
    assert.match(unknown.headers.get("content-type") || "", /json/);
    // The API docs are not published in production.
    assert.equal((await fetch(`${ORIGIN}/docs`)).status, 404);
});

test("the public config points at the demo sign-in and the admin site on the same host", async () => {
    const config = (await (await fetch(`${ORIGIN}/api/v1/config`)).json()) as {
        auth: { provider: string; issuer: string };
        adminUrl: string;
        demoMode: boolean;
    };
    assert.equal(config.demoMode, true);
    assert.equal(config.auth.provider, "mock");
    assert.equal(config.auth.issuer, `${ORIGIN}/oauth`);
    assert.equal(config.adminUrl, `${ORIGIN}/admin`);
});

test("the demo sign-in lives under /oauth", async () => {
    const discovery = (await (await fetch(`${ORIGIN}/oauth/.well-known/openid-configuration`)).json()) as Record<string, string>;
    assert.equal(discovery.issuer, `${ORIGIN}/oauth`);
    assert.equal(discovery.authorization_endpoint, `${ORIGIN}/oauth/authorize`);
    assert.equal(discovery.jwks_uri, `${ORIGIN}/oauth/jwks`);
    assert.equal((await fetch(discovery.jwks_uri!)).status, 200);
});

test("the admin site lives under /admin: links, redirects and the sign-in page", async () => {
    const login = await (await fetch(`${ORIGIN}/admin/login`)).text();
    assert.match(login, /href="\/admin\/auth\/mock"/);
    assert.match(login, /href="\/admin\/static\/styles\.css"/);
    assert.equal((await fetch(`${ORIGIN}/admin/static/styles.css`)).status, 200);

    // Signed-out visitors are sent to the admin sign-in, not to the web app's /login.
    const redirected = await fetch(`${ORIGIN}/admin/drivers?status=pending`, { redirect: "manual" });
    assert.equal(redirected.status, 302);
    assert.equal(redirected.headers.get("location"), `/admin/login?returnTo=${encodeURIComponent("/admin/drivers?status=pending")}`);
});

test("demo data is seeded at start-up", async () => {
    // The dev sign-in lists the seeded accounts (picked by the page for the rider's role).
    const start = await fetch(
        `${ORIGIN}/oauth/authorize?response_type=code&client_id=rideshare-app&redirect_uri=${encodeURIComponent(`${ORIGIN}/auth`)}&scope=openid&code_challenge=${"a".repeat(43)}&code_challenge_method=S256&state=x`
    );
    const html = await start.text();
    assert.equal(start.status, 200);
    assert.match(html, /Asha Rider/);
    assert.match(html, /Demo mode/);
});

test("the web app and API send security headers, and the demo allows online payments", async () => {
    const res = await fetch(`${ORIGIN}/`);
    const csp = res.headers.get("content-security-policy") || "";
    assert.match(csp, /script-src 'self'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.match(res.headers.get("strict-transport-security") || "", /max-age=/);
    const config = (await (await fetch(`${ORIGIN}/api/v1/config`)).json()) as { paymentMethods: string[] };
    assert.deepEqual(config.paymentMethods, ["cash", "card", "upi"]);
});
