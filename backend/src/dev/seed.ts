/**
 * Demo data: the accounts and past rides on the dev sign-in page. Safe to run more than once.
 * The seeded emails match the quick-pick accounts on the dev sign-in page.
 */
import crypto from "node:crypto";
import config from "../config.ts";
import { isMain } from "../shared/is-main.ts";
import * as db from "../db/index.ts";
import { documents } from "../services/storage/index.ts";
import { buildPdf } from "./pdf.ts";
import * as drivers from "../services/drivers/service.ts";
import * as savedPlaces from "../services/saved-places/service.ts";
import * as users from "../services/users/service.ts";
import type { PaymentMethod, Point, Role, UserRow, VehicleType } from "../shared/types.ts";

// Around Ghatkopar / Vidyavihar, Mumbai (the default service area).
const SPOTS = {
    ghatkopar: { lat: 19.0863, lng: 72.9081, name: "Ghatkopar Station" },
    vidyavihar: { lat: 19.0728, lng: 72.8999, name: "Vidyavihar Station" },
    powai: { lat: 19.1176, lng: 72.906, name: "Powai Lake" },
    bkc: { lat: 19.0662, lng: 72.8654, name: "BKC" },
    airport: { lat: 19.0974, lng: 72.8746, name: "Mumbai Airport T2" }
};

// A tiny but valid PDF used as a placeholder document.
async function placeholderPdf(title: string): Promise<string> {
    const name = `${crypto.randomUUID()}.pdf`;
    await documents.put(name, buildPdf([`RideShare demo document: ${title}`]));
    return name;
}

async function ensureUser({ email, name, phone, role }: { email: string; name: string; phone: string; role: Role }): Promise<UserRow> {
    const existing = await users.getByEmail(email);
    if (existing) return existing;
    await db.run(
        `INSERT INTO users (email, name, phone, phone_verified, role, onboarding_complete)
         VALUES (?, ?, ?, 1, ?, 1)`,
        email,
        name,
        phone,
        role
    );
    return (await users.getByEmail(email))!;
}

interface Vehicle {
    license: string;
    type: VehicleType;
    make: string;
    model: string;
    plate: string;
    color: string;
    year: number;
}

/** A date `years` from today, as YYYY-MM-DD (for document expiry dates). */
function yearsFromNow(years: number): string {
    const date = new Date();
    date.setFullYear(date.getFullYear() + years);
    return date.toISOString().slice(0, 10);
}

async function ensureDriver(user: UserRow, vehicle: Vehicle, status: "approved" | "pending", spot: Point): Promise<void> {
    if (await drivers.get(user.id)) return;
    await drivers.submit(
        user.id,
        {
            licenseNumber: vehicle.license,
            vehicleType: vehicle.type,
            vehicleMake: vehicle.make,
            vehicleModel: vehicle.model,
            vehiclePlate: vehicle.plate,
            vehicleColor: vehicle.color,
            vehicleYear: vehicle.year,
            licenseExpiry: yearsFromNow(8),
            insuranceExpiry: yearsFromNow(1)
        },
        {
            licenseDoc: await placeholderPdf(`Driving licence ${vehicle.license}`),
            rcDoc: await placeholderPdf(`RC ${vehicle.plate}`),
            insuranceDoc: await placeholderPdf(`Insurance ${vehicle.plate}`)
        }
    );
    if (status === "approved") {
        await db.run(
            "UPDATE drivers SET verification_status = 'approved', reviewed_at = datetime('now'), lat = ?, lng = ? WHERE user_id = ?",
            spot.lat,
            spot.lng,
            user.id
        );
    }
}

async function activity(
    userId: number,
    type: string,
    rideId: number | null,
    metadata: Record<string, unknown>,
    daysAgo: number
): Promise<void> {
    await db.run(
        `INSERT INTO activity_events (user_id, type, entity_type, entity_id, metadata, created_at)
         VALUES (?, ?, ?, ?, ?, datetime('now', ?))`,
        userId,
        type,
        rideId ? "ride" : null,
        rideId,
        JSON.stringify(metadata),
        `-${daysAgo} days`
    );
}

interface PastTrip {
    from: keyof typeof SPOTS;
    to: keyof typeof SPOTS;
    km: number;
    min: number;
    fare: number;
    method: PaymentMethod;
    outcome: "paid" | "pending" | "cancelled";
    daysAgo: number;
}

/** A few finished trips so ride history, earnings, payments and timelines aren't empty. */
async function seedHistory(rider: UserRow, driver: UserRow): Promise<number> {
    const already = (await db.one<{ n: number }>("SELECT COUNT(*) AS n FROM rides WHERE rider_id = ?", rider.id))!;
    if (already.n > 0) return 0;

    const trips: PastTrip[] = [
        { from: "ghatkopar", to: "powai", km: 5.4, min: 22, fare: 181, method: "cash", outcome: "paid", daysAgo: 6 },
        { from: "vidyavihar", to: "bkc", km: 7.9, min: 31, fare: 238, method: "card", outcome: "paid", daysAgo: 3 },
        { from: "powai", to: "airport", km: 9.2, min: 35, fare: 267, method: "upi", outcome: "pending", daysAgo: 1 },
        { from: "ghatkopar", to: "bkc", km: 8.1, min: 30, fare: 240, method: "cash", outcome: "cancelled", daysAgo: 2 }
    ];

    for (const trip of trips) {
        const from = SPOTS[trip.from];
        const to = SPOTS[trip.to];
        const ago = `-${trip.daysAgo} days`;
        const cancelled = trip.outcome === "cancelled";
        const rideId = await db.insert(
            `INSERT INTO rides (rider_id, driver_id, pickup_name, pickup_lat, pickup_lng, drop_name, drop_lat, drop_lng,
                                vehicle_type, distance_km, duration_min, fare, otp, status, route_geometry,
                                payment_method, payment_status, cancelled_by, cancel_reason,
                                requested_at, accepted_at, arrived_at, started_at, completed_at, cancelled_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'car', ?, ?, ?, '0000', ?, ?, ?, ?, ?, ?,
                     datetime('now', ?, '-40 minutes'), datetime('now', ?, '-38 minutes'),
                     CASE WHEN ? = 1 THEN NULL ELSE datetime('now', ?, '-32 minutes') END,
                     CASE WHEN ? = 1 THEN NULL ELSE datetime('now', ?, '-30 minutes') END,
                     CASE WHEN ? = 1 THEN NULL ELSE datetime('now', ?) END,
                     CASE WHEN ? = 1 THEN datetime('now', ?, '-35 minutes') END)`,
            rider.id,
            driver.id,
            from.name,
            from.lat,
            from.lng,
            to.name,
            to.lat,
            to.lng,
            trip.km,
            trip.min,
            trip.fare,
            cancelled ? "cancelled" : "completed",
            JSON.stringify([
                [from.lat, from.lng],
                [to.lat, to.lng]
            ]),
            trip.method,
            cancelled ? "unpaid" : trip.outcome,
            cancelled ? "rider" : null,
            cancelled ? "Plans changed" : null,
            ago,
            ago,
            cancelled ? 1 : 0,
            ago,
            cancelled ? 1 : 0,
            ago,
            cancelled ? 1 : 0,
            ago,
            cancelled ? 1 : 0,
            ago
        );

        for (const userId of [rider.id, driver.id])
            await activity(userId, "ride.requested", rideId, { fare: trip.fare, paymentMethod: trip.method }, trip.daysAgo);
        if (cancelled) {
            for (const userId of [rider.id, driver.id])
                await activity(userId, "ride.cancelled", rideId, { cancelledBy: "rider", reason: "Plans changed" }, trip.daysAgo);
            continue;
        }
        for (const userId of [rider.id, driver.id]) await activity(userId, "ride.completed", rideId, { fare: trip.fare }, trip.daysAgo);
        // Both sides rated the paid trips, so ratings show up from the start.
        if (trip.outcome === "paid") {
            const rate = "INSERT INTO ride_ratings (ride_id, rater_id, ratee_id, stars, tags) VALUES (?, ?, ?, ?, ?)";
            await db.run(rate, rideId, rider.id, driver.id, trip.daysAgo > 4 ? 5 : 4, JSON.stringify(["Safe driving", "Polite"]));
            await db.run(rate, rideId, driver.id, rider.id, 5, JSON.stringify(["On time"]));
        }

        const status = trip.outcome === "paid" ? "succeeded" : "pending";
        const paymentId = await db.insert(
            `INSERT INTO payments (ride_id, rider_id, driver_id, amount, currency, method, status, provider, created_at, updated_at, paid_at)
             VALUES (?, ?, ?, ?, 'INR', ?, ?, ?, datetime('now', ?), datetime('now', ?), CASE WHEN ? = 'succeeded' THEN datetime('now', ?) END)`,
            rideId,
            rider.id,
            driver.id,
            trip.fare,
            trip.method,
            status,
            trip.method === "cash" ? "cash" : "mock",
            ago,
            ago,
            status,
            ago
        );
        for (const userId of [rider.id, driver.id]) {
            await activity(userId, `payment.${status}`, rideId, { paymentId, amount: trip.fare, method: trip.method }, trip.daysAgo);
        }
    }
    return trips.length;
}

/**
 * Adds the demo accounts and a few past rides. Safe to run more than once. Refuses to run in
 * production unless DEMO_MODE=true (a public demo with fake data).
 */
export async function seed({ quiet = false }: { quiet?: boolean } = {}): Promise<void> {
    if (config.isProduction && !config.demoMode) {
        throw new Error("Refusing to seed demo data in production (set DEMO_MODE=true for a fake-data demo).");
    }
    await db.ready();

    const rider = await ensureUser({ email: config.demo.riderEmail, name: "Asha Rider", phone: "+919800000001", role: "rider" });

    const driver = await ensureUser({ email: config.demo.driverEmail, name: "Ravi Driver", phone: "+919800000002", role: "driver" });
    await ensureDriver(
        driver,
        {
            license: "MH0220190012345",
            type: "car",
            make: "Maruti Suzuki",
            model: "Dzire",
            plate: "MH 02 AB 1234",
            color: "White",
            year: 2021
        },
        "approved",
        SPOTS.ghatkopar
    );

    const pending = await ensureUser({
        email: "pending.driver@example.test",
        name: "Priya Pending",
        phone: "+919800000003",
        role: "driver"
    });
    await ensureDriver(
        pending,
        {
            license: "MH0320210054321",
            type: "auto",
            make: "Bajaj",
            model: "RE Compact",
            plate: "MH 03 CD 5678",
            color: "Green",
            year: 2022
        },
        "pending",
        SPOTS.vidyavihar
    );

    const trips = await seedHistory(rider, driver);
    if (!(await savedPlaces.list(rider.id)).length) {
        await savedPlaces.save(rider.id, { label: "Home", ...SPOTS.ghatkopar });
        await savedPlaces.save(rider.id, { label: "Work", ...SPOTS.bkc });
    }

    if (!quiet) {
        console.log(`
Seeded demo data:
  Rider              ${config.demo.riderEmail}${trips ? `   (${trips} past rides with payments)` : ""}
  Driver (approved)  ${config.demo.driverEmail}   (car, near Ghatkopar)
  Driver (pending)   pending.driver@example.test
  Admin              admin@example.test   (admin role, admin app only)
Sign in with "Dev sign-in" and pick one of these accounts. With Auth0 configured, sign in with
the users you created in your Auth0 tenant instead (see docs/auth0-setup.md).
`);
    }
}

if (isMain(import.meta.url)) {
    try {
        await seed();
        await db.close();
    } catch (err) {
        console.error((err as Error).message);
        process.exit(1);
    }
}
