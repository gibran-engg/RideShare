import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import test from "node:test";
import assert from "node:assert/strict";

/**
 * Production safety nets, checked against real server processes (configuration is read once at start-up):
 *   - a real deployment (Auth0 configured, no demo mode) takes cash only and has no test checkout page;
 *   - the demo refuses to start on a database that holds real people.
 */

const ROOT = path.join(import.meta.dirname, "..", "..");
const PORT = 4711;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const dirs: string[] = [];

function tempDir(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rideshare-hardening-"));
    dirs.push(dir);
    return dir;
}

function serverEnv(dir: string, extra: Record<string, string>): NodeJS.ProcessEnv {
    return {
        ...process.env,
        NODE_ENV: "production",
        PUBLIC_URL: ORIGIN,
        PORT: String(PORT),
        SESSION_SECRET: "test-secret",
        PAYMENT_WEBHOOK_SECRET: "test-webhook-secret",
        DATABASE_PATH: path.join(dir, "h.db"),
        UPLOAD_DIR: path.join(dir, "uploads"),
        WEB_DIST: path.join(dir, "dist"),
        API_PORT: "",
        ADMIN_APP_URL: "",
        MOCK_OAUTH_URL: "",
        API_URL: "",
        WEB_URL: "",
        ...extra
    };
}

async function stop(child: ChildProcess): Promise<void> {
    if (child.exitCode !== null) return;
    const exited = new Promise((resolve) => child.once("exit", resolve));
    child.kill();
    await exited;
}

test.after(() => {
    for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

test("a real deployment accepts cash only and has no test checkout page", async () => {
    const dir = tempDir();
    const child = spawn(process.execPath, ["src/server.ts"], {
        cwd: ROOT,
        env: serverEnv(dir, {
            DEMO_MODE: "",
            AUTH0_DOMAIN: "example.us.auth0.com",
            AUTH0_AUDIENCE: "https://api.example.test",
            AUTH0_APP_CLIENT_ID: "test-client"
        }),
        stdio: ["ignore", "pipe", "pipe"]
    });
    let output = "";
    child.stdout!.on("data", (chunk) => (output += chunk));
    child.stderr!.on("data", (chunk) => (output += chunk));
    try {
        let up = false;
        for (let attempt = 0; attempt < 100 && !up; attempt++) {
            if (child.exitCode !== null) throw new Error(`Server exited early:\n${output}`);
            up = await fetch(`${ORIGIN}/api/v1/health`).then(
                (res) => res.ok,
                () => false
            );
            if (!up) await new Promise((resolve) => setTimeout(resolve, 100));
        }
        assert.ok(up, `Server did not start:\n${output}`);

        const config = (await (await fetch(`${ORIGIN}/api/v1/config`)).json()) as { paymentMethods: string[]; auth: { provider: string } };
        assert.equal(config.auth.provider, "auth0");
        assert.deepEqual(config.paymentMethods, ["cash"]);
        assert.equal((await fetch(`${ORIGIN}/pay/mock/mock_cs_anything`)).status, 404);
        assert.equal((await fetch(`${ORIGIN}/oauth/jwks`)).status, 404, "no test sign-in outside the demo");
    } finally {
        await stop(child);
    }
});

test("the demo refuses to start on a database that has real accounts", () => {
    const dir = tempDir();
    const env = serverEnv(dir, { DEMO_MODE: "true" });
    // A real person's account, created the way the app would.
    const insert = spawnSync(
        process.execPath,
        [
            "--input-type=module",
            "-e",
            `const db = await import("./src/db/index.ts"); db.open(); db.get().prepare("INSERT INTO users (email, name) VALUES ('someone@gmail.com', 'Someone')").run();`
        ],
        { cwd: ROOT, env, encoding: "utf8" }
    );
    assert.equal(insert.status, 0, insert.stderr);

    const start = spawnSync(process.execPath, ["src/server.ts"], { cwd: ROOT, env, encoding: "utf8", timeout: 20_000 });
    assert.notEqual(start.status, 0);
    assert.match(start.stderr, /aren't @example\.test/);
});
