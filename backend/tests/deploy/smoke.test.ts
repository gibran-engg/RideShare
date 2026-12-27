import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import test from "node:test";
import assert from "node:assert/strict";
import { pgFromTemplate } from "../helpers/pg.ts";
import { smoke } from "../../scripts/smoke.ts";

/**
 * The post-deploy smoke test (scripts/smoke.ts, run by CI against the built container) has to do two things:
 * pass on a healthy deployment, and fail loudly on a broken one. Both are tested here against the real
 * single-host server, in production mode, as separate processes.
 */

const children: ChildProcess[] = [];
const dirs: string[] = [];

async function boot(port: number, { withWebApp }: { withWebApp: boolean }): Promise<string> {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rideshare-smoke-"));
    dirs.push(dir);
    const dist = path.join(dir, "dist");
    if (withWebApp) {
        fs.mkdirSync(dist, { recursive: true });
        fs.writeFileSync(path.join(dist, "index.html"), '<!doctype html><title>RideShare</title><div id="root"></div>');
    }
    const origin = `http://127.0.0.1:${port}`;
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
            DATABASE_PATH: pgFromTemplate(path.join(dir, "pg")),
            UPLOAD_DIR: path.join(dir, "uploads"),
            WEB_DIST: dist,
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
            API_PORT: "",
            ADMIN_APP_URL: "",
            MOCK_OAUTH_URL: "",
            API_URL: "",
            WEB_URL: ""
        },
        stdio: ["ignore", "pipe", "pipe"]
    });
    children.push(child);
    child.stdout!.on("data", (chunk) => (output += chunk));
    child.stderr!.on("data", (chunk) => (output += chunk));
    for (let attempt = 0; attempt < 600; attempt++) {
        if (child.exitCode !== null) throw new Error(`Server exited early:\n${output}`);
        try {
            if ((await fetch(`${origin}/api/v1/health`)).ok) return origin;
        } catch {
            // Not listening yet.
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`Server did not start:\n${output}`);
}

test.after(async () => {
    for (const child of children) {
        if (child.exitCode === null) {
            const exited = new Promise((resolve) => child.once("exit", resolve));
            child.kill();
            await exited;
        }
    }
    for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

test("smoke passes on a healthy deployment", async () => {
    const origin = await boot(4713, { withWebApp: true });
    const results = await smoke(origin);
    assert.deepEqual(
        results.filter((result) => !result.ok),
        []
    );
    assert.ok(results.length >= 8, `ran ${results.length} checks, including the demo sign-in`);
    assert.ok(results.some((result) => /demo sign-in/.test(result.name)));
});

test("smoke fails, naming the problem, when the web app is missing from the image", async () => {
    const origin = await boot(4714, { withWebApp: false });
    const results = await smoke(origin);
    const failed = results.filter((result) => !result.ok);
    assert.deepEqual(
        failed.map((result) => result.name),
        ["web app is served, with its security headers"]
    );
    assert.match(failed[0]!.detail, /web app is missing/);
});

test("smoke reports an unreachable server as failures, not a crash", async () => {
    const results = await smoke("http://127.0.0.1:9");
    assert.ok(results.length > 0);
    assert.ok(results.every((result) => !result.ok));
});
