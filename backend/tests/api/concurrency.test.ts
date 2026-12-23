import { startServers, stopServers } from "../helpers/env.ts";
import http from "node:http";
import test from "node:test";
import assert from "node:assert/strict";
import config from "../../src/config.ts";
import * as db from "../../src/db/index.ts";
import * as drivers from "../../src/services/drivers/service.ts";
import * as paymentGateway from "../../src/services/payments/gateway.ts";
import * as users from "../../src/services/users/service.ts";
import { GHATKOPAR, POWAI, onboard, stamp } from "../helpers/app.ts";
import type { Json, App } from "../helpers/app.ts";

/**
 * Things that only go wrong when requests overlap. Every test here fires its requests at the same
 * moment over real HTTP (Promise.all), because a bug like a double booking or a double charge
 * never shows up when one person clicks around.
 */

let urls: Awaited<ReturnType<typeof startServers>>;
let slowRouter: http.Server;
const realRouter = config.geo.osrmUrl;
test.before(async () => {
    urls = await startServers();
    // A routing server that answers slowly (then errors, so the straight-line estimate is used). Real
    // lookups take hundreds of milliseconds; that gap is where overlapping requests slip through.
    slowRouter = http.createServer((req, res) => setTimeout(() => res.writeHead(500).end(), 250));
    await new Promise<void>((resolve) => slowRouter.listen(0, "127.0.0.1", resolve));
    config.geo.osrmUrl = `http://127.0.0.1:${(slowRouter.address() as { port: number }).port}`;
});
test.after(async () => {
    config.geo.osrmUrl = realRouter;
    slowRouter.closeAllConnections();
    slowRouter.close();
    await stopServers();
});

const V1 = { prefix: "/api/v1" as const };

function adminId(): number {
    return users.findOrCreateFromIdentity({ provider: "test", subject: "admin", email: "admin@example.test", emailVerified: true }).user.id;
}

async function readyDriver(): Promise<App> {
    const email = stamp("race-driver");
    const driver = await onboard(urls.api, "driver", email, { vehicleType: "car", ...V1 });
    drivers.review(users.getByEmail(email)!.id, adminId(), "approved");
    await driver.ok("POST", "/driver/location", { lat: 19.09, lng: 72.91 });
    await driver.ok("POST", "/driver/online", { online: true });
    return driver;
}

const trip = { pickup: GHATKOPAR, drop: POWAI, vehicleType: "car" };
const count = (sql: string, ...args: (string | number)[]): number =>
    Number(
        (
            db
                .get()
                .prepare(sql)
                .get(...args) as Record<string, number>
        ).n
    );

test("five drivers accept the same ride at once: exactly one wins", async () => {
    const rider = await onboard(urls.api, "rider", stamp("race-rider"), V1);
    const contenders = await Promise.all([1, 2, 3, 4, 5].map(() => readyDriver()));
    const { ride } = await rider.ok("POST", "/rides", trip);

    const results = await Promise.all(contenders.map((driver) => driver.call("POST", `/rides/${ride.id}/accept`)));

    const winners = results.filter((res) => res.status === 200);
    assert.equal(winners.length, 1, `statuses: ${results.map((res) => res.status)}`);
    for (const loser of results.filter((res) => res.status !== 200)) {
        assert.equal(loser.status, 409);
        assert.equal(loser.body.error.code, "RIDE_UNAVAILABLE");
    }
    assert.equal((await rider.ok("GET", `/rides/${ride.id}`)).ride.status, "accepted");
    await rider.ok("POST", `/rides/${ride.id}/cancel`, {});
});

test("a double tap on Book with one Idempotency-Key creates one ride and every tap gets it", async () => {
    const email = stamp("race-idem");
    const rider = await onboard(urls.api, "rider", email, V1);
    const key = { "idempotency-key": `tap-${Date.now()}` };

    const taps = await Promise.all([1, 2, 3, 4, 5].map(() => rider.call("POST", "/rides", trip, key)));

    assert.deepEqual(
        taps.map((tap) => tap.status),
        [201, 201, 201, 201, 201],
        JSON.stringify(taps.map((tap) => tap.body))
    );
    const ids = new Set(taps.map((tap) => tap.body.ride.id));
    assert.equal(ids.size, 1, "every tap sees the same ride");
    assert.equal(count("SELECT COUNT(*) AS n FROM rides WHERE rider_id = ?", users.getByEmail(email)!.id), 1);
    await rider.ok("POST", `/rides/${[...ids][0]}/cancel`, {});
});

test("booking at once without a key still creates only one ride (the active-ride guard)", async () => {
    const rider = await onboard(urls.api, "rider", stamp("race-nokey"), V1);

    const taps = await Promise.all([1, 2, 3, 4].map(() => rider.call("POST", "/rides", trip)));

    const created = taps.filter((tap) => tap.status === 201);
    assert.equal(created.length, 1, `statuses: ${taps.map((tap) => tap.status)}`);
    for (const refused of taps.filter((tap) => tap.status !== 201)) assert.equal(refused.body.error.code, "ACTIVE_RIDE_EXISTS");
    await rider.ok("POST", `/rides/${created[0]!.body.ride.id}/cancel`, {});
});

test("the same payment webhook delivered five times at once changes the payment once", async () => {
    const email = stamp("race-pay");
    const rider = await onboard(urls.api, "rider", email, V1);
    const driver = await readyDriver();
    const { ride } = await rider.ok("POST", "/rides", { ...trip, paymentMethod: "upi" });
    await driver.ok("POST", `/rides/${ride.id}/accept`);
    await driver.ok("POST", `/rides/${ride.id}/arrived`);
    const arrived = (await rider.ok("GET", `/rides/${ride.id}`)).ride;
    await driver.ok("POST", `/rides/${ride.id}/start`, { otp: arrived.otp });
    await driver.ok("POST", `/rides/${ride.id}/complete`);

    const checkout = await rider.ok("POST", `/rides/${ride.id}/payments/checkout`, { method: "upi" });
    const body = JSON.stringify({ sessionId: checkout.checkoutUrl.split("/").pop(), outcome: "succeeded" });
    const send = () =>
        fetch(`${urls.api}/api/v1/payments/webhook`, {
            method: "POST",
            headers: { "content-type": "application/json", "x-rideshare-signature": paymentGateway.sign(body) },
            body
        });

    const responses = await Promise.all([1, 2, 3, 4, 5].map(send));

    assert.deepEqual(
        responses.map((res) => res.status),
        [200, 200, 200, 200, 200]
    );
    assert.equal(count("SELECT COUNT(*) AS n FROM payments WHERE ride_id = ?", ride.id), 1, "one payment per ride");
    assert.equal((await rider.ok("GET", `/rides/${ride.id}/payment`)).payment.status, "succeeded");
    // The activity timeline records the payment once, not once per delivery.
    assert.equal(
        count("SELECT COUNT(*) AS n FROM activity_events WHERE user_id = ? AND type = 'payment.succeeded'", users.getByEmail(email)!.id),
        1
    );
});

test("completing a trip twice at once opens one payment and one succeeds", async () => {
    const rider = await onboard(urls.api, "rider", stamp("race-done"), V1);
    const driver = await readyDriver();
    const { ride } = await rider.ok("POST", "/rides", trip);
    await driver.ok("POST", `/rides/${ride.id}/accept`);
    await driver.ok("POST", `/rides/${ride.id}/arrived`);
    const arrived = (await rider.ok("GET", `/rides/${ride.id}`)).ride;
    await driver.ok("POST", `/rides/${ride.id}/start`, { otp: arrived.otp });

    const results = await Promise.all([1, 2, 3].map(() => driver.call("POST", `/rides/${ride.id}/complete`)));

    assert.equal(results.filter((res) => res.status === 200).length, 1, `statuses: ${results.map((res) => res.status)}`);
    assert.equal(count("SELECT COUNT(*) AS n FROM payments WHERE ride_id = ?", ride.id), 1);
});

test("wrong OTPs fired together never start the trip, and the right one still can", async () => {
    const rider = await onboard(urls.api, "rider", stamp("race-otp"), V1);
    const driver = await readyDriver();
    const { ride } = await rider.ok("POST", "/rides", trip);
    await driver.ok("POST", `/rides/${ride.id}/accept`);
    await driver.ok("POST", `/rides/${ride.id}/arrived`);
    const before = (await rider.ok("GET", `/rides/${ride.id}`)).ride;
    // Any four-digit code that isn't the real one.
    const wrong = before.otp === "0000" ? "1111" : "0000";

    const guesses = await Promise.all(Array.from({ length: 8 }, () => driver.call("POST", `/rides/${ride.id}/start`, { otp: wrong })));

    assert.ok(
        guesses.every((res) => res.status === 422 || res.status === 400 || res.status === 409),
        `statuses: ${guesses.map((res) => res.status)}`
    );
    assert.equal((await rider.ok("GET", `/rides/${ride.id}`)).ride.status, "arrived");
    // Brute force has been cut off: a fresh code was issued after too many wrong tries, and it works.
    const after = (await rider.ok("GET", `/rides/${ride.id}`)).ride as Json;
    const started = await driver.call("POST", `/rides/${ride.id}/start`, { otp: after.otp });
    assert.equal(started.status, 200, JSON.stringify(started.body));
});
