import "../helpers/env.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { AppError, ERROR_STATUS } from "../../src/shared/errors.ts";
import * as activity from "../../src/services/activity/service.ts";
import * as db from "../../src/db/index.ts";
import * as paymentGateway from "../../src/services/payments/gateway.ts";
import * as rideState from "../../src/services/rides/state.ts";
import type { RideStatus } from "../../src/shared/types.ts";
import { toPage, pageLimit } from "../../src/shared/pagination.ts";

const STATUSES: RideStatus[] = ["requested", "accepted", "arrived", "in_progress", "completed", "cancelled"];
const ACTORS = ["rider", "driver", "admin"] as const;

await test("ride state machine: exactly the documented transitions are legal", () => {
    const legal = new Set([
        "requested>accepted:driver",
        "requested>cancelled:rider",
        "requested>cancelled:admin",
        "accepted>arrived:driver",
        "accepted>requested:driver",
        "accepted>cancelled:rider",
        "accepted>cancelled:admin",
        "arrived>in_progress:driver",
        "arrived>requested:driver",
        "arrived>cancelled:rider",
        "arrived>cancelled:admin",
        "in_progress>completed:driver",
        "in_progress>cancelled:admin"
    ]);
    for (const from of STATUSES) {
        for (const to of STATUSES) {
            for (const actor of ACTORS) {
                const key = `${from}>${to}:${actor}`;
                assert.equal(rideState.canTransition(from, to, actor), legal.has(key), key);
                if (legal.has(key)) assert.doesNotThrow(() => rideState.assertTransition(from, to, actor));
                else
                    assert.throws(
                        () => rideState.assertTransition(from, to, actor),
                        (err: unknown) => err instanceof AppError && err.code === "RIDE_STATE_CONFLICT"
                    );
            }
        }
    }
});

await test("ride state machine: finished rides are terminal and riders can't cancel a started trip", () => {
    for (const to of STATUSES) {
        for (const actor of ACTORS) {
            assert.ok(!rideState.canTransition("completed", to, actor));
            assert.ok(!rideState.canTransition("cancelled", to, actor));
        }
        assert.ok(!rideState.canTransition("in_progress", to, "rider"));
    }
    assert.ok(rideState.isActive("arrived"));
    assert.ok(!rideState.isActive("completed"));
});

await test("every error code maps to an HTTP status", () => {
    for (const [code, status] of Object.entries(ERROR_STATUS)) {
        const err = new AppError(code as keyof typeof ERROR_STATUS, "x");
        assert.equal(err.status, status);
        assert.ok(status >= 400 && status < 600);
    }
});

await test("migrations build the full schema once", async () => {
    await db.ready();
    const files = db.migrationFiles();
    assert.equal(await db.schemaVersion(), files.at(-1)!.version);
    const applied = await db.all<{ version: number }>("SELECT version FROM schema_migrations ORDER BY version");
    assert.deepEqual(
        applied.map((row) => row.version),
        files.map((file) => file.version),
        "each migration is recorded exactly once"
    );

    const tables = (
        await db.all<{ table_name: string }>("SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema()")
    ).map((row) => row.table_name);
    for (const table of ["users", "rides", "payments", "activity_events", "idempotency_keys"]) assert.ok(tables.includes(table), table);
    const rideColumns = (
        await db.all<{ column_name: string }>(
            "SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'rides'"
        )
    ).map((row) => row.column_name);
    assert.ok(rideColumns.includes("payment_method") && rideColumns.includes("payment_status"));
});

await test("datetime() gives the same text timestamps SQLite did, so stored times and queries keep their shape", async () => {
    const now = await db.one<{ t: string; later: string; earlier: string }>(
        "SELECT datetime('now') AS t, datetime('now', '+330 minutes') AS later, datetime('now', ?) AS earlier",
        "-2 days"
    );
    assert.match(now!.t, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    const ms = (value: string) => Date.parse(value.replace(" ", "T") + "Z");
    assert.ok(Math.abs(ms(now!.later) - ms(now!.t) - 330 * 60_000) < 2000);
    assert.ok(Math.abs(ms(now!.t) - ms(now!.earlier) - 2 * 86_400_000) < 2000);
});

await test("email addresses are unique ignoring case", async () => {
    await db.run("INSERT INTO users (email) VALUES (?)", "Case@Example.test");
    await assert.rejects(
        () => db.run("INSERT INTO users (email) VALUES (?)", "case@example.TEST"),
        (err: unknown) => db.isUniqueViolation(err)
    );
    await db.run("DELETE FROM users WHERE lower(email) = 'case@example.test'");
});

await test("a failed transaction leaves nothing behind, and nested ones join the outer", async () => {
    await assert.rejects(
        db.transaction(async () => {
            await db.run("INSERT INTO users (email) VALUES (?)", "rollback@example.test");
            await db.transaction(async () => {
                await db.run("INSERT INTO users (email) VALUES (?)", "rollback2@example.test");
            });
            throw new Error("boom");
        }),
        /boom/
    );
    const left = await db.one<{ n: number }>("SELECT COUNT(*) AS n FROM users WHERE email LIKE 'rollback%@example.test'");
    assert.equal(left!.n, 0);
});

await test("payment webhooks: only correctly signed bodies are accepted", () => {
    const gateway = new paymentGateway.MockGateway();
    const session = gateway.createCheckout({
        paymentId: 1,
        amount: 100,
        currency: "INR",
        method: "card",
        description: "test",
        returnUrl: "http://127.0.0.1:4600/trips/1",
        baseUrl: "http://127.0.0.1:4600"
    });
    assert.match(session.url, /\/pay\/mock\/mock_cs_[0-9a-f]{24}$/);
    assert.ok(gateway.session(session.id));

    const { rawBody, signature } = gateway.webhookFor(session.id, "succeeded");
    assert.deepEqual(gateway.verifyWebhook(rawBody, signature), { sessionId: session.id, outcome: "succeeded" });
    assert.equal(gateway.session(session.id), null, "a session is used once");

    assert.equal(gateway.verifyWebhook(rawBody, undefined), null);
    assert.equal(
        gateway.verifyWebhook(
            rawBody,
            signature.replace(/.$/, (c) => (c === "0" ? "1" : "0"))
        ),
        null
    );
    const forged = JSON.stringify({ sessionId: session.id, outcome: "failed" });
    assert.equal(gateway.verifyWebhook(forged, signature), null, "signature is bound to the body");
    assert.equal(gateway.verifyWebhook("not json", paymentGateway.sign("not json")), null);
});

await test("activity: ride events land on both participants' timelines", () => {
    const entries = activity.entriesFor("ride.accepted", { rideId: 7, riderId: 1, driverId: 2, actorId: 2 });
    assert.deepEqual(
        entries.map((e) => [e.userId, e.type, e.entityId, e.metadata?.by]),
        [
            [1, "ride.accepted", 7, "driver"],
            [2, "ride.accepted", 7, "self"]
        ]
    );
    const requested = activity.entriesFor("ride.requested", {
        rideId: 8,
        riderId: 1,
        driverId: null,
        actorId: 1,
        fare: 120,
        paymentMethod: "upi"
    });
    assert.equal(requested.length, 1, "no driver yet");
    assert.equal(activity.entriesFor("driver.location_updated", { userId: 2 }).length, 0, "location pings are not activity");
    for (const type of ["auth.signed_in", "ride.completed", "payment.succeeded"]) assert.ok(activity.ACTIVITY_LABELS[type], type);
});

await test("pagination: cursor is the last id, and only when there is more", () => {
    const rows = [{ id: 9 }, { id: 7 }, { id: 4 }];
    assert.deepEqual(toPage(rows, 2), { items: [{ id: 9 }, { id: 7 }], nextCursor: 7 });
    assert.deepEqual(toPage(rows.slice(0, 2), 2), { items: [{ id: 9 }, { id: 7 }], nextCursor: null });
    assert.equal(pageLimit({ limit: 1000 }), 100);
    assert.equal(pageLimit({}), 20);
    assert.equal(pageLimit({ limit: 0 }), 20);
});
