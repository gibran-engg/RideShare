import { startServers, stopServers } from "../helpers/env.ts";
import test from "node:test";
import assert from "node:assert/strict";
import * as db from "../../src/db/index.ts";
import * as status from "../../src/services/system/status.ts";
import * as metrics from "../../src/shared/metrics.ts";
import { App } from "../helpers/app.ts";
import { Client } from "../helpers/client.ts";

/** What an operator can see about the running system: readiness, request metrics and the admin health card. */

const urls = await startServers();

const ready = () =>
    fetch(`${urls.api}/api/v1/health/ready`).then(async (res) => ({
        status: res.status,
        body: (await res.json()) as Record<string, string>
    }));

await test("percentiles: p50 is the middle, p95 the slow tail", () => {
    const samples = Array.from({ length: 100 }, (_, i) => i + 1);
    assert.equal(metrics.percentile(samples, 0.5), 50);
    assert.equal(metrics.percentile(samples, 0.95), 95);
    assert.equal(metrics.percentile([], 0.95), 0);
    assert.equal(metrics.percentile([7], 0.95), 7);
});

await test("readiness is ready while the sweeper reports, and 503 once its heartbeat goes stale", async () => {
    await status.publish();
    assert.deepEqual(await ready(), { status: 200, body: { status: "ready", database: "ok", sweeper: "ok" } });

    // The heartbeat stops (the sweeper died or the event loop is wedged).
    const longAgo = Date.now() - status.staleAfterMs() - 1000;
    const heartbeat = JSON.parse((await db.one<{ value: string }>("SELECT value FROM system_status WHERE key = 'api'"))!.value);
    await db.run("UPDATE system_status SET value = ? WHERE key = 'api'", JSON.stringify({ ...heartbeat, publishedAt: longAgo }));
    assert.deepEqual(await ready(), { status: 503, body: { status: "not_ready", database: "ok", sweeper: "stale" } });

    // /health still says the process is alive: liveness and readiness are different questions.
    assert.equal((await fetch(`${urls.api}/api/v1/health`)).status, 200);

    await status.publish();
    assert.equal((await ready()).status, 200);
});

await test("with no heartbeat ever, the API is not ready", async () => {
    await db.run("DELETE FROM system_status WHERE key = 'api'");
    assert.deepEqual(await status.readiness(), { ready: false, database: "ok", sweeper: "unknown" });
    await status.publish();
    assert.equal((await status.readiness()).ready, true);
});

await test("requests are counted by route pattern with their status and latency", async () => {
    const before = metrics.snapshot();
    const anonymous = new App(urls.api, "/api/v1");
    await anonymous.call("GET", "/config");
    await anonymous.call("GET", "/config");
    await anonymous.call("GET", "/me"); // 401
    await fetch(`${urls.api}/api/v1/no-such-route`); // 404

    const after = metrics.snapshot();
    assert.equal(after.requests - before.requests, 4);
    assert.equal(after.clientErrors - before.clientErrors, 2);
    assert.equal(after.serverErrors, before.serverErrors);
    assert.ok(after.p95Ms >= after.p50Ms);

    await status.publish();
    const published = (await status.read())!;
    assert.equal(published.metrics.requests, after.requests);
    assert.ok(published.pid > 0);
    const routes = metrics.snapshot(1000).slowestRoutes.map((r) => r.route);
    // Patterns without the mount prefix, so /api and /api/v1 are one route and /rides/12 isn't a route of its own.
    assert.ok(routes.includes("GET /config"), `routes: ${routes}`);
    assert.ok(
        routes.every((route) => !/\/api\b|\/\d+/.test(route)),
        `routes are patterns, not raw URLs: ${routes}`
    );
});

await test("the admin dashboard shows the System health card", async () => {
    await status.publish({ driversOffline: 2, ridesReleased: 1, requestsExpired: 3 });
    const admin = new Client();
    const page = await admin.signIn(urls.admin, "admin@example.test", "Admin");
    assert.match(page.text, /System health/);
    assert.match(page.text, /Ready/);
    assert.match(page.text, /2 drivers offline, 1 rides re-queued, 3 requests expired/);
    assert.match(page.text, /Response time/);
    // The console says how this admin got in: the role in the ID token, and who issued it.
    assert.match(page.text, /class="badge badge-info">admin</);
    assert.match(page.text, /via dev sign-in/);
});

await test("stop the servers", () => stopServers());
