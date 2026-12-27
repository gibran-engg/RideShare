import "../helpers/env.ts";
import test from "node:test";
import assert from "node:assert/strict";
import * as db from "../../src/db/index.ts";
import * as drivers from "../../src/services/drivers/service.ts";
import * as fare from "../../src/services/rides/fare.ts";
import * as geo from "../../src/services/places/service.ts";
import * as otp from "../../src/services/users/otp.ts";
import * as rides from "../../src/services/rides/service.ts";
import * as sms from "../../src/services/notifications/sms.ts";
import * as users from "../../src/services/users/service.ts";
import type { Point, Role, UserRow, VehicleType } from "../../src/shared/types.ts";

await db.ready();

const GHATKOPAR = { lat: 19.0863, lng: 72.9081, name: "Ghatkopar Station" };
const POWAI = { lat: 19.1176, lng: 72.906, name: "Powai" };
const KURLA = { lat: 19.0653, lng: 72.8794, name: "Kurla" };
const VASHI = { lat: 19.0771, lng: 72.9986, name: "Vashi" };
const COLABA = { lat: 18.922, lng: 72.8347, name: "Gateway of India" };

let counter = 0;
async function makeUser(role: Role, { vehicleType = "car" as VehicleType, at = GHATKOPAR as Point } = {}): Promise<UserRow> {
    counter += 1;
    const email = `svc-${role}-${counter}-${Date.now()}@example.test`;
    const { user } = await users.findOrCreateFromIdentity({
        provider: "test",
        subject: email,
        email,
        emailVerified: true,
        name: `${role} ${counter}`
    });
    await users.saveProfile(user.id, { name: user.name!, phone: `+9190000${String(counter).padStart(5, "0")}`, role });
    await users.markPhoneVerified(user.id);
    await users.completeOnboarding(user.id);
    if (role === "driver") {
        await drivers.submit(
            user.id,
            {
                licenseNumber: "MH0120200000001",
                vehicleType,
                vehicleMake: "Tata",
                vehicleModel: "Nexon",
                vehiclePlate: `MH 01 ZZ ${1000 + counter}`,
                vehicleYear: 2022,
                licenseExpiry: "2099-01-01",
                insuranceExpiry: "2099-01-01"
            },
            { licenseDoc: "x.pdf", rcDoc: "y.pdf", insuranceDoc: "z.pdf" }
        );
        await db.run("UPDATE drivers SET verification_status = 'approved' WHERE user_id = ?", user.id);
        await drivers.setLocation(user.id, at);
        await drivers.setOnline(user.id, true);
    }
    return (await users.getById(user.id))!;
}

// 13:00 in India (07:30 UTC): normal pricing.
const NOON_IST = new Date("2026-11-11T07:30:00Z");

await test("fares respect the minimum and grow with distance", () => {
    assert.equal(fare.calculate("bike", 0.5, 3, NOON_IST), fare.RATE_CARD.bike.minimum);
    assert.ok(fare.calculate("car", 20, 50, NOON_IST) > fare.calculate("car", 5, 15, NOON_IST));
    assert.ok(fare.calculate("car", 10, 25, NOON_IST) > fare.calculate("bike", 10, 25, NOON_IST));
});

await test("routing falls back to a straight-line estimate when OSRM is unreachable", async () => {
    const route = await geo.route(COLABA, { lat: 19.1197, lng: 72.8464 });
    assert.equal(route.source, "estimate");
    assert.ok(route.distanceKm > 20 && route.distanceKm < 35, `got ${route.distanceKm} km`);
    assert.equal(route.geometry.length, 2);
});

await test("estimates validate coordinates", async () => {
    await assert.rejects(rides.estimate({ lat: 999, lng: 0 }, POWAI), /pickup location/);
    await assert.rejects(rides.estimate(GHATKOPAR, GHATKOPAR), /too close/);
    const quote = await rides.estimate(GHATKOPAR, POWAI);
    assert.deepEqual(
        quote.options.map((o) => o.type),
        ["bike", "auto", "car"]
    );
});

await test("identity linking: same provider subject returns the same user, verified email links providers", async () => {
    const email = `link-${Date.now()}@example.test`;
    const first = await users.findOrCreateFromIdentity({ provider: "google", subject: "g-1" + email, email, emailVerified: true });
    const again = await users.findOrCreateFromIdentity({ provider: "google", subject: "g-1" + email, email, emailVerified: true });
    const other = await users.findOrCreateFromIdentity({ provider: "other-idp", subject: "o-1" + email, email, emailVerified: true });
    assert.equal(first.isNew, true);
    assert.equal(again.isNew, false);
    assert.equal(again.user.id, first.user.id);
    assert.equal(other.user.id, first.user.id);
    // An unverified email can't take over the existing account.
    await assert.rejects(
        () => users.findOrCreateFromIdentity({ provider: "x", subject: "s", email, emailVerified: false }),
        /Verify your email/
    );
});

await test("Auth0 roles: rider or driver from the token is applied; no role or both roles leave it to onboarding", async () => {
    const email = `roles-${Date.now()}@example.test`;
    const { user } = await users.findOrCreateFromIdentity({ provider: "auth0", subject: `auth0|${email}`, email, emailVerified: false });
    assert.equal(user.role, null, "an unverified email may still create a new account");
    assert.equal((await users.applyRoles(user, ["admin"])).role, null);
    assert.equal((await users.applyRoles(user, ["rider", "driver"])).role, null);
    assert.equal((await users.applyRoles(user, ["driver"])).role, "driver");
    assert.equal((await users.getById(user.id))!.role, "driver");
});

await test("phone OTP: wrong code counts attempts, right code verifies once", async () => {
    const user = await makeUser("rider");
    await db.run("DELETE FROM otp_codes WHERE user_id = ?", user.id);
    assert.equal(await otp.issue(user.id, user.phone!), true);
    assert.equal(await otp.issue(user.id, user.phone!), false, "resend cooldown");
    const code = (await sms.latestForUser(user.id, 1))[0]!.message.slice(0, 6);
    assert.equal((await otp.verify(user.id, user.phone, code === "000000" ? "111111" : "000000")).ok, false);
    assert.equal((await otp.verify(user.id, user.phone, code)).ok, true);
    assert.equal((await otp.verify(user.id, user.phone, code)).ok, false, "single use");
});

await test("ride lifecycle with OTP and earnings", async () => {
    const rider = await makeUser("rider");
    const driver = await makeUser("driver");

    const ride = await rides.request(rider.id, { pickup: GHATKOPAR, drop: POWAI, vehicleType: "car" });
    assert.equal(ride.status, "requested");
    assert.ok(JSON.parse(ride.route_geometry!).length >= 2);
    await assert.rejects(rides.request(rider.id, { pickup: KURLA, drop: POWAI, vehicleType: "car" }), /already have a ride/);
    assert.ok((await rides.openRequestsFor(await drivers.get(driver.id))).some((r) => r.id === ride.id));

    await rides.accept(ride.id, driver.id);
    await assert.rejects(() => rides.complete(ride.id, driver.id), /can't be updated/);
    await assert.rejects(() => rides.start(ride.id, driver.id, "1234"), /arrived/);
    const arrived = await rides.arrive(ride.id, driver.id);
    assert.match(arrived.otp, /^\d{4}$/);
    await assert.rejects(() => rides.start(ride.id, driver.id, "12345"), /doesn't match/);
    await rides.start(ride.id, driver.id, arrived.otp);
    await assert.rejects(() => rides.cancel(ride.id, { by: "rider", userId: rider.id }), /no longer be cancelled/);
    const done = await rides.complete(ride.id, driver.id);
    assert.equal(done.status, "completed");
    assert.equal((await rides.earnings(driver.id)).total.amount, ride.fare);
    assert.equal(done.payment_status, "paid");
});

await test("only one driver can accept a ride", async () => {
    const rider = await makeUser("rider");
    const first = await makeUser("driver");
    const second = await makeUser("driver");
    const ride = await rides.request(rider.id, { pickup: GHATKOPAR, drop: KURLA, vehicleType: "car" });
    await rides.accept(ride.id, first.id);
    await assert.rejects(() => rides.accept(ride.id, second.id), /no longer available/);
});

await test("drivers don't see requests for other vehicle types or far away", async () => {
    const rider = await makeUser("rider");
    const bike = await makeUser("driver", { vehicleType: "bike" });
    const ride = await rides.request(rider.id, { pickup: GHATKOPAR, drop: VASHI, vehicleType: "auto" });
    assert.ok(!(await rides.openRequestsFor(await drivers.get(bike.id))).some((r) => r.id === ride.id));

    const far = await makeUser("driver", { vehicleType: "auto", at: COLABA });
    assert.ok(!(await rides.openRequestsFor(await drivers.get(far.id))).some((r) => r.id === ride.id));
    await rides.cancel(ride.id, { by: "rider", userId: rider.id });
});

await test("a driver releasing a ride puts it back in the queue", async () => {
    const rider = await makeUser("rider");
    const driver = await makeUser("driver");
    const ride = await rides.request(rider.id, { pickup: GHATKOPAR, drop: POWAI, vehicleType: "car" });
    await rides.accept(ride.id, driver.id);
    const released = await rides.cancel(ride.id, { by: "driver", userId: driver.id });
    assert.equal(released.status, "requested");
    assert.equal(released.driver_id, null);
    await rides.cancel(ride.id, { by: "rider", userId: rider.id });
});

await test("unapproved drivers can't go online", async () => {
    const user = await makeUser("rider");
    await assert.rejects(() => drivers.setOnline(user.id, true), /isn't approved/);
});

await test("admin dashboard: the trend covers the last 7 days, oldest first, and counts today's rides", async () => {
    const days = await rides.trend(7);
    assert.equal(days.length, 7);
    assert.deepEqual(
        days.map((day) => day.day),
        [...days.map((day) => day.day)].sort()
    );
    assert.equal(days[6]!.day, new Date().toISOString().slice(0, 10));
    const stats = await rides.stats();
    assert.equal(typeof stats.avgFare, "number");
    assert.equal(typeof stats.cancelledRides, "number");
});
