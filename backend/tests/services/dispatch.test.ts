import "../helpers/env.ts";
import test from "node:test";
import assert from "node:assert/strict";
import * as db from "../../src/db/index.ts";
import * as dispatch from "../../src/services/dispatch/service.ts";
import * as drivers from "../../src/services/drivers/service.ts";
import * as rides from "../../src/services/rides/service.ts";
import * as users from "../../src/services/users/service.ts";
import type { Point, Role, UserRow, VehicleType } from "../../src/shared/types.ts";

/** Dispatch housekeeping: unanswered requests expire, and drivers whose app went quiet stop counting as online. */

db.open();

const GHATKOPAR = { lat: 19.0863, lng: 72.9081, name: "Ghatkopar Station" };
const POWAI = { lat: 19.1176, lng: 72.906, name: "Powai" };

let counter = 0;
function makeUser(role: Role, { vehicleType = "car" as VehicleType, at = GHATKOPAR as Point } = {}): UserRow {
    counter += 1;
    const email = `dispatch-${role}-${counter}-${Date.now()}@example.test`;
    const { user } = users.findOrCreateFromIdentity({
        provider: "test",
        subject: email,
        email,
        emailVerified: true,
        name: `${role} ${counter}`
    });
    users.saveProfile(user.id, { name: user.name!, phone: `+9192000${String(counter).padStart(5, "0")}`, role });
    users.markPhoneVerified(user.id);
    users.completeOnboarding(user.id);
    if (role === "driver") {
        drivers.submit(
            user.id,
            {
                licenseNumber: "MH0120200000003",
                vehicleType,
                vehicleMake: "Tata",
                vehicleModel: "Nexon",
                vehiclePlate: `MH 01 DD ${1000 + counter}`,
                vehicleYear: 2022,
                licenseExpiry: "2099-01-01",
                insuranceExpiry: "2099-01-01"
            },
            { licenseDoc: "x.pdf", rcDoc: "y.pdf", insuranceDoc: "z.pdf" }
        );
        db.get().prepare("UPDATE drivers SET verification_status = 'approved' WHERE user_id = ?").run(user.id);
        drivers.setLocation(user.id, at);
        drivers.setOnline(user.id, true);
    }
    return users.getById(user.id)!;
}

const ageDriver = (id: number, seconds: number) =>
    db.get().prepare("UPDATE drivers SET location_updated_at = datetime('now', ?) WHERE user_id = ?").run(`-${seconds} seconds`, id);
const ageRequest = (id: number, seconds: number) =>
    db.get().prepare("UPDATE rides SET requested_at = datetime('now', ?) WHERE id = ?").run(`-${seconds} seconds`, id);

test("a request nobody takes is cancelled after the wait limit, and a fresh one is left alone", async () => {
    const rider = makeUser("rider");
    const other = makeUser("rider");
    const old = await rides.request(rider.id, { pickup: GHATKOPAR, drop: POWAI, vehicleType: "car" });
    const fresh = await rides.request(other.id, { pickup: GHATKOPAR, drop: POWAI, vehicleType: "car" });
    ageRequest(old.id, 10 * 60);

    const result = dispatch.sweep();
    assert.ok(result.requestsExpired >= 1);

    const expired = rides.get(old.id)!;
    assert.equal(expired.status, "cancelled");
    assert.equal(expired.cancelled_by, "system");
    assert.equal(expired.cancel_reason, "No drivers available");
    assert.equal(expired.cancellation_fee, 0);
    assert.equal(rides.get(fresh.id)!.status, "requested");
    // The rider is free to book again.
    assert.equal(rides.activeForRider(rider.id), null);
});

test("a driver can't accept a request that has just expired", async () => {
    const rider = makeUser("rider");
    const driver = makeUser("driver");
    const ride = await rides.request(rider.id, { pickup: GHATKOPAR, drop: POWAI, vehicleType: "car" });
    ageRequest(ride.id, 10 * 60);
    dispatch.sweep();
    assert.throws(() => rides.accept(ride.id, driver.id), { code: "RIDE_UNAVAILABLE" });
});

test("a driver who stops reporting a position goes offline and drops out of nearby cabs and requests", () => {
    const driver = makeUser("driver");
    assert.ok(drivers.onlineNear(GHATKOPAR, 5).some((d) => d.user_id === driver.id));

    ageDriver(driver.id, 5 * 60);
    // Stale drivers are hidden at once, before the sweep has even run.
    assert.ok(!drivers.onlineNear(GHATKOPAR, 5).some((d) => d.user_id === driver.id));

    const result = dispatch.sweep();
    assert.ok(result.driversOffline >= 1);
    assert.equal(Boolean(drivers.get(driver.id)!.is_online), false);
});

test("a driver who keeps reporting stays online", () => {
    const driver = makeUser("driver");
    ageDriver(driver.id, 60);
    dispatch.sweep();
    assert.equal(Boolean(drivers.get(driver.id)!.is_online), true);
    drivers.setLocation(driver.id, GHATKOPAR);
    assert.ok(drivers.onlineNear(GHATKOPAR, 5).some((d) => d.user_id === driver.id));
});

test("a ride accepted by a driver who then disappears goes back to the queue with a fresh wait", async () => {
    const rider = makeUser("rider");
    const driver = makeUser("driver");
    const booked = await rides.request(rider.id, { pickup: GHATKOPAR, drop: POWAI, vehicleType: "car" });
    ageRequest(booked.id, 4 * 60 + 50);
    rides.accept(booked.id, driver.id);
    rides.arrive(booked.id, driver.id);

    ageDriver(driver.id, 5 * 60);
    const result = dispatch.sweep();
    assert.equal(result.ridesReleased, 1);

    const ride = rides.get(booked.id)!;
    assert.equal(ride.status, "requested");
    assert.equal(ride.driver_id, null);
    assert.equal(ride.otp, "");
    assert.equal(Boolean(drivers.get(driver.id)!.is_online), false);
    // Its wait for a new driver starts over, so it isn't expired straight away.
    assert.equal(rides.get(booked.id)!.status, "requested");
    dispatch.sweep();
    assert.equal(rides.get(booked.id)!.status, "requested");
});

test("a trip already in progress is never touched, even if the driver's position goes quiet", async () => {
    const rider = makeUser("rider");
    const driver = makeUser("driver");
    const booked = await rides.request(rider.id, { pickup: GHATKOPAR, drop: POWAI, vehicleType: "car" });
    rides.accept(booked.id, driver.id);
    const arrived = rides.arrive(booked.id, driver.id);
    rides.start(booked.id, driver.id, arrived.otp);

    ageDriver(driver.id, 10 * 60);
    dispatch.sweep();
    assert.equal(rides.get(booked.id)!.status, "in_progress");
    assert.equal(Boolean(drivers.get(driver.id)!.is_online), true);
});
