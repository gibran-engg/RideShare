import "../helpers/env.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import * as db from "../../src/db/index.ts";
import * as activity from "../../src/services/activity/service.ts";
import * as chat from "../../src/services/chat/service.ts";
import * as dispatch from "../../src/services/dispatch/service.ts";
import * as drivers from "../../src/services/drivers/service.ts";
import * as payments from "../../src/services/payments/service.ts";
import * as ratings from "../../src/services/ratings/service.ts";
import * as rides from "../../src/services/rides/service.ts";
import * as sms from "../../src/services/notifications/sms.ts";
import * as users from "../../src/services/users/service.ts";
import type { Role, UserRow } from "../../src/shared/types.ts";

/**
 * Lesson from the system-design video: when something is slow, a missing index is the first suspect, but
 * indexing everything just slows writes. So this runs a whole ride through the services, records every SQL
 * statement they prepare, and asks SQLite for each one's query plan. A statement that reads a whole table
 * ("SCAN <table>" with no index) fails the test unless it is listed below with the reason it is fine.
 * New code that adds an unindexed lookup fails here, not in production.
 */

db.open();
const GHATKOPAR = { lat: 19.0863, lng: 72.9081, name: "Ghatkopar Station" };
const POWAI = { lat: 19.1176, lng: 72.906, name: "Powai" };

let counter = 0;
function makeUser(role: Role): UserRow {
    counter += 1;
    const email = `plan-${role}-${counter}-${Date.now()}@example.test`;
    const { user } = users.findOrCreateFromIdentity({
        provider: "test",
        subject: email,
        email,
        emailVerified: true,
        name: `${role} ${counter}`
    });
    users.saveProfile(user.id, { name: user.name!, phone: `+9193000${String(counter).padStart(5, "0")}`, role });
    users.markPhoneVerified(user.id);
    users.completeOnboarding(user.id);
    if (role === "driver") {
        drivers.submit(
            user.id,
            {
                licenseNumber: "MH0120200000004",
                vehicleType: "car",
                vehicleMake: "Tata",
                vehicleModel: "Nexon",
                vehiclePlate: `MH 01 PP ${1000 + counter}`,
                vehicleYear: 2022,
                licenseExpiry: "2099-01-01",
                insuranceExpiry: "2099-01-01"
            },
            { licenseDoc: "x.pdf", rcDoc: "y.pdf", insuranceDoc: "z.pdf" }
        );
        db.get().prepare("UPDATE drivers SET verification_status = 'approved' WHERE user_id = ?").run(user.id);
        drivers.setLocation(user.id, GHATKOPAR);
        drivers.setOnline(user.id, true);
    }
    return users.getById(user.id)!;
}

/** Every distinct SQL statement the code prepares while `run` executes. */
async function recordSql(run: () => Promise<void>): Promise<string[]> {
    const seen = new Set<string>();
    const original = DatabaseSync.prototype.prepare;
    DatabaseSync.prototype.prepare = function (this: DatabaseSync, sql: string) {
        seen.add(sql.replace(/\s+/g, " ").trim());
        return original.call(this, sql);
    };
    try {
        await run();
    } finally {
        DatabaseSync.prototype.prepare = original;
    }
    return [...seen];
}

/** Statements allowed to read a whole table, each with why. Anything else must use an index. */
const ALLOWED_SCANS: { match: RegExp; why: string }[] = [
    {
        match: /^SELECT COUNT\(\*\) FROM (users|rides)$/,
        why: "admin dashboard totals; fine at this size (keep a counter if it ever gets slow)"
    },
    {
        match: /^SELECT COUNT\(\*\) FROM \w+ WHERE .*(role|verification_status|is_online|date\(requested_at\)) /,
        why: "admin dashboard counts"
    },
    { match: /^SELECT date\(requested_at\) AS day/, why: "admin 7-day trend, one grouped pass" },
    {
        match: /^SELECT r\.\*.*WHERE \(\? = '' OR r\.status = \?\) AND \(\? IS NULL OR r\.id < \?\) ORDER BY r\.id DESC LIMIT/,
        why: "admin rides list: walks newest first and stops at the page size"
    },
    {
        match: /^SELECT d\.\*.*WHERE \(\? = '' OR d\.verification_status = \?\) ORDER BY d\.submitted_at DESC/,
        why: "admin driver list: a short list reviewed by hand"
    }
];

/** The whole-table reads in a statement's plan: "SCAN rides", but not "SCAN rides USING INDEX ...". */
function wholeTableScans(sql: string): string[] {
    const conn = db.get();
    const marks = (sql.match(/\?/g) || []).length;
    const plan = conn.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...Array(marks).fill(null)) as { detail: string }[];
    return plan.map((row) => row.detail).filter((detail) => /^SCAN \w+\s*$/.test(detail.trim()));
}

test("the checker itself notices an unindexed lookup", () => {
    assert.ok(wholeTableScans("SELECT * FROM rides WHERE fare = ?").length > 0);
    assert.equal(wholeTableScans("SELECT * FROM rides WHERE rider_id = ? ORDER BY id DESC").length, 0);
});

test("no hot-path query reads a whole table", async () => {
    const sqls = await recordSql(async () => {
        const rider = makeUser("rider");
        const driver = makeUser("driver");
        const ride = await rides.request(rider.id, { pickup: GHATKOPAR, drop: POWAI, vehicleType: "car" });
        rides.openRequestsFor(drivers.get(driver.id));
        drivers.onlineNear(GHATKOPAR, 5);
        rides.accept(ride.id, driver.id);
        rides.fingerprint(rider.id);
        rides.fingerprint(driver.id);
        rides.activeForRider(rider.id);
        rides.activeForDriver(driver.id);
        rides.arrive(ride.id, driver.id);
        rides.start(ride.id, driver.id, rides.get(ride.id)!.otp);
        chat.send(ride.id, rider.id, "hi");
        chat.list(ride.id, driver.id);
        rides.complete(ride.id, driver.id);
        ratings.rate(ride.id, rider.id, { stars: 5, tags: [], comment: "" } as never);
        payments.forRide(ride.id, rider.id);
        rides.historyFor(rider.id, "rider");
        rides.historyFor(driver.id, "driver");
        rides.earnings(driver.id);
        rides.riderSummary(rider.id);
        activity.listFor(rider.id);
        payments.forUser(rider.id, "rider");
        sms.latestForUser(rider.id, 1);
        dispatch.sweep();
        // The admin screens.
        rides.list({} as never);
        rides.stats();
        rides.trend(7);
        drivers.list("pending");
        // Phone verification looks up the latest code.
        for (const step of [
            () => users.resendCode(users.getById(rider.id)!),
            () => users.verifyPhone(users.getById(rider.id)!, "000000")
        ]) {
            try {
                step();
            } catch {
                // Rate limited or a wrong code: the lookups still ran.
            }
        }
    });
    assert.ok(sqls.length > 40, `expected to record the app's queries, got ${sqls.length}`);

    const offenders: string[] = [];
    for (const sql of sqls) {
        if (!/^(SELECT|WITH|UPDATE|DELETE)/i.test(sql)) continue;
        const scans = wholeTableScans(sql);
        if (scans.length && !ALLOWED_SCANS.some((rule) => rule.match.test(sql)))
            offenders.push(`${scans.join(", ")}  <-  ${sql.slice(0, 200)}`);
    }
    assert.deepEqual(
        offenders,
        [],
        "these statements read a whole table; add an index (a migration) or list them as allowed with a reason"
    );
});
