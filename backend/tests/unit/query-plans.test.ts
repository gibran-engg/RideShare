import "../helpers/env.ts";
import test from "node:test";
import assert from "node:assert/strict";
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
 * statement it runs, and asks Postgres for each one's query plan. A statement that reads a whole table
 * ("SCAN <table>" with no index) fails the test unless it is listed below with the reason it is fine.
 * New code that adds an unindexed lookup fails here, not in production.
 */

await db.ready();
const GHATKOPAR = { lat: 19.0863, lng: 72.9081, name: "Ghatkopar Station" };
const POWAI = { lat: 19.1176, lng: 72.906, name: "Powai" };

let counter = 0;
async function makeUser(role: Role): Promise<UserRow> {
    counter += 1;
    const email = `plan-${role}-${counter}-${Date.now()}@example.test`;
    const { user } = await users.findOrCreateFromIdentity({
        provider: "test",
        subject: email,
        email,
        emailVerified: true,
        name: `${role} ${counter}`
    });
    await users.saveProfile(user.id, { name: user.name!, phone: `+9193000${String(counter).padStart(5, "0")}`, role });
    await users.markPhoneVerified(user.id);
    await users.completeOnboarding(user.id);
    if (role === "driver") {
        await drivers.submit(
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
        await db.run("UPDATE drivers SET verification_status = 'approved' WHERE user_id = ?", user.id);
        await drivers.setLocation(user.id, GHATKOPAR);
        await drivers.setOnline(user.id, true);
    }
    return (await users.getById(user.id))!;
}

/** Every distinct SQL statement the code runs while `run` executes. */
async function recordSql(run: () => Promise<void>): Promise<string[]> {
    const seen = new Set<string>();
    const stop = db.observe((sql) => seen.add(sql.replace(/\s+/g, " ").trim()));
    try {
        await run();
    } finally {
        stop();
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
        match: /^SELECT COUNT\(\*\) FROM \w+ WHERE .*(role|verification_status|is_online|left\(requested_at, 10\)) /,
        why: "admin dashboard counts"
    },
    { match: /^SELECT left\(requested_at, 10\) AS day/, why: "admin 7-day trend, one grouped pass" },
    {
        match: /^SELECT r\.\*.*WHERE \(\? = '' OR r\.status = \?\) AND \(\? IS NULL OR r\.id < \?\) ORDER BY r\.id DESC LIMIT/,
        why: "admin rides list: walks newest first and stops at the page size"
    },
    {
        match: /^SELECT d\.\*.*WHERE \(\? = '' OR d\.verification_status = \?\) ORDER BY d\.submitted_at DESC/,
        why: "admin driver list: a short list reviewed by hand"
    }
];

/**
 * The whole-table reads in a statement's plan. On a table this small Postgres would scan it anyway, so the planner is
 * told scans are very expensive: a "Seq Scan" that is still in the plan then means no index could serve the statement.
 */
let prepared = 0;
async function wholeTableScans(sql: string): Promise<string[]> {
    const marks = (sql.match(/\?/g) || []).length;
    const name = `plan_${++prepared}`;
    const plan: string[] = [];
    await db
        .transaction(async () => {
            await db.exec("SET LOCAL enable_seqscan = off");
            // A generic plan: with a real value (or NULL) bound, the planner would fold `col = NULL` away and show no scan at all.
            await db.exec("SET LOCAL plan_cache_mode = force_generic_plan");
            await db.exec(`PREPARE ${name} AS ${db.toPostgres(sql)}`);
            const rows = await db.all<Record<string, string>>(
                `EXPLAIN EXECUTE ${name}${marks ? `(${Array(marks).fill("NULL").join(", ")})` : ""}`
            );
            plan.push(...rows.map((row) => Object.values(row)[0]!));
            await db.exec(`DEALLOCATE ${name}`);
            throw new Error("rollback");
        })
        .catch((err: Error) => {
            if (err.message !== "rollback") throw err;
        });
    return plan.map((line) => line.trim()).filter((line) => /Seq Scan on \w+/.test(line));
}

await test("the checker itself notices an unindexed lookup", async () => {
    assert.ok((await wholeTableScans("SELECT * FROM rides WHERE fare = ?")).length > 0);
    assert.equal((await wholeTableScans("SELECT * FROM rides WHERE rider_id = ? ORDER BY id DESC")).length, 0);
});

await test("no hot-path query reads a whole table", async () => {
    const sqls = await recordSql(async () => {
        const rider = await makeUser("rider");
        const driver = await makeUser("driver");
        const ride = await rides.request(rider.id, { pickup: GHATKOPAR, drop: POWAI, vehicleType: "car" });
        await rides.openRequestsFor(await drivers.get(driver.id));
        await drivers.onlineNear(GHATKOPAR, 5);
        await rides.accept(ride.id, driver.id);
        await rides.fingerprint(rider.id);
        await rides.fingerprint(driver.id);
        await rides.activeForRider(rider.id);
        await rides.activeForDriver(driver.id);
        await rides.arrive(ride.id, driver.id);
        await rides.start(ride.id, driver.id, (await rides.get(ride.id))!.otp);
        await chat.send(ride.id, rider.id, "hi");
        await chat.list(ride.id, driver.id);
        await rides.complete(ride.id, driver.id);
        await ratings.rate(ride.id, rider.id, { stars: 5, tags: [], comment: "" } as never);
        await payments.forRide(ride.id, rider.id);
        await rides.historyFor(rider.id, "rider");
        await rides.historyFor(driver.id, "driver");
        await rides.earnings(driver.id);
        await rides.riderSummary(rider.id);
        await activity.listFor(rider.id);
        await payments.forUser(rider.id, "rider");
        await sms.latestForUser(rider.id, 1);
        await dispatch.sweep();
        // The admin screens.
        await rides.list({} as never);
        await rides.stats();
        await rides.trend(7);
        await drivers.list("pending");
        // Phone verification looks up the latest code.
        for (const step of [
            async () => users.resendCode((await users.getById(rider.id))!),
            async () => users.verifyPhone((await users.getById(rider.id))!, "000000")
        ]) {
            try {
                await step();
            } catch {
                // Rate limited or a wrong code: the lookups still ran.
            }
        }
    });
    assert.ok(sqls.length > 40, `expected to record the app's queries, got ${sqls.length}`);

    const offenders: string[] = [];
    for (const sql of sqls) {
        if (!/^(SELECT|WITH|UPDATE|DELETE)/i.test(sql)) continue;
        const scans = await wholeTableScans(sql);
        if (scans.length && !ALLOWED_SCANS.some((rule) => rule.match.test(sql)))
            offenders.push(`${scans.join(", ")}  <-  ${sql.slice(0, 200)}`);
    }
    assert.deepEqual(
        offenders,
        [],
        "these statements read a whole table; add an index (a migration) or list them as allowed with a reason"
    );
});
