import * as db from "../../db/index.ts";
import { ACTIVE_STATUSES, STATUS_TIMESTAMP } from "./state.ts";
import type {
    NamedPoint,
    Page,
    PageQuery,
    PaymentMethod,
    RidePaymentStatus,
    RideRow,
    RideStatus,
    VehicleType
} from "../../shared/types.ts";
import { pageLimit, toPage } from "../../shared/pagination.ts";

const ACTIVE_SQL = ACTIVE_STATUSES.map((status) => `'${status}'`).join(", ");

const SELECT_RIDE = `
    SELECT r.*,
           rider.name AS rider_name, rider.phone AS rider_phone,
           driver.name AS driver_name, driver.phone AS driver_phone,
           d.vehicle_make, d.vehicle_model, d.vehicle_plate, d.vehicle_color,
           d.lat AS driver_lat, d.lng AS driver_lng
    FROM rides r
    JOIN users rider ON rider.id = r.rider_id
    LEFT JOIN users driver ON driver.id = r.driver_id
    LEFT JOIN drivers d ON d.user_id = r.driver_id`;

// Columns a transition may set besides status/timestamps (never user-controlled names).
type RideColumn =
    | "driver_id"
    | "accepted_at"
    | "arrived_at"
    | "requested_at"
    | "cancelled_by"
    | "cancel_reason"
    | "payment_status"
    | "cancellation_fee"
    | "otp"
    | "otp_expires_at"
    | "otp_attempts";

type ColumnValue = string | number | null;

export async function get(id: number): Promise<RideRow | null> {
    return (await db.one<RideRow>(`${SELECT_RIDE} WHERE r.id = ?`, id)) ?? null;
}

export async function activeFor(column: "rider_id" | "driver_id", userId: number): Promise<RideRow | null> {
    return (
        (await db.one<RideRow>(
            `${SELECT_RIDE} WHERE r.${column} = ? AND r.status IN (${ACTIVE_SQL}) ORDER BY r.id DESC LIMIT 1`,
            userId
        )) ?? null
    );
}

export interface NewRide {
    riderId: number;
    pickup: NamedPoint;
    drop: NamedPoint;
    vehicleType: VehicleType;
    distanceKm: number;
    durationMin: number;
    fare: number;
    pricingSegment: "normal" | "peak" | "night";
    fareMultiplier: number;
    fareBase: number;
    fareDistance: number;
    fareTime: number;
    routeGeometry: [number, number][];
    paymentMethod: PaymentMethod;
}

export function insert(ride: NewRide): Promise<number> {
    return db.insert(
        `INSERT INTO rides (rider_id, pickup_name, pickup_lat, pickup_lng, drop_name, drop_lat, drop_lng,
                            vehicle_type, distance_km, duration_min, fare, otp, route_geometry, payment_method,
                            pricing_segment, fare_multiplier, fare_base, fare_distance, fare_time)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?)`,
        ride.riderId,
        ride.pickup.name,
        ride.pickup.lat,
        ride.pickup.lng,
        ride.drop.name,
        ride.drop.lat,
        ride.drop.lng,
        ride.vehicleType,
        ride.distanceKm,
        ride.durationMin,
        ride.fare,
        JSON.stringify(ride.routeGeometry),
        ride.paymentMethod,
        ride.pricingSegment,
        ride.fareMultiplier,
        ride.fareBase,
        ride.fareDistance,
        ride.fareTime
    );
}

/**
 * Move a ride to `to`, but only if nobody changed it since it was read at `version`
 * (optimistic locking). Returns false when another request won the race.
 */
export async function transition(
    id: number,
    version: number,
    to: RideStatus,
    set: Partial<Record<RideColumn, ColumnValue>> = {}
): Promise<boolean> {
    const assignments = ["status = ?", "version = version + 1"];
    const values: ColumnValue[] = [to];
    const timestamp = STATUS_TIMESTAMP[to];
    if (timestamp) assignments.push(`${timestamp} = datetime('now')`);
    for (const [column, value] of Object.entries(set)) {
        assignments.push(`${column} = ?`);
        values.push(value as ColumnValue);
    }
    const changed = await db.run(`UPDATE rides SET ${assignments.join(", ")} WHERE id = ? AND version = ?`, ...values, id, version);
    return changed > 0;
}

/** A new trip OTP (or a cleared one), with its expiry; bumps the version so both apps refresh. */
export async function setOtp(id: number, otp: string, expiresAt: number | null): Promise<void> {
    await db.run("UPDATE rides SET otp = ?, otp_expires_at = ?, otp_attempts = 0, version = version + 1 WHERE id = ?", otp, expiresAt, id);
}

/** Counts a wrong OTP entry and returns how many there have been for the current code. */
export async function countOtpAttempt(id: number): Promise<number> {
    const row = await db.one<{ otp_attempts: number }>(
        "UPDATE rides SET otp_attempts = otp_attempts + 1 WHERE id = ? RETURNING otp_attempts",
        id
    );
    return row!.otp_attempts;
}

export async function markSos(id: number): Promise<void> {
    await db.run("UPDATE rides SET sos_at = COALESCE(sos_at, datetime('now')), version = version + 1 WHERE id = ?", id);
}

export async function setShareToken(id: number, token: string): Promise<void> {
    await db.run("UPDATE rides SET share_token = COALESCE(share_token, ?) WHERE id = ?", token, id);
}

export async function getByShareToken(token: string): Promise<RideRow | null> {
    return (await db.one<RideRow>(`${SELECT_RIDE} WHERE r.share_token = ?`, token)) ?? null;
}

export async function setPaymentStatus(id: number, status: RidePaymentStatus): Promise<void> {
    await db.run("UPDATE rides SET payment_status = ?, version = version + 1 WHERE id = ?", status, id);
}

export function requestedOfType(vehicleType: VehicleType): Promise<RideRow[]> {
    return db.all<RideRow>(`${SELECT_RIDE} WHERE r.status = 'requested' AND r.vehicle_type = ? ORDER BY r.id`, vehicleType);
}

/** Requests nobody took within `seconds` of being made (or of being released by a driver). */
export function requestsWaitingLongerThan(seconds: number): Promise<RideRow[]> {
    return db.all<RideRow>(
        `${SELECT_RIDE} WHERE r.status = 'requested' AND r.requested_at <= datetime('now', ?) ORDER BY r.id`,
        `-${Math.floor(seconds)} seconds`
    );
}

/** Rides a rider took or trips a driver made, newest first. */
export async function historyFor(column: "rider_id" | "driver_id", userId: number, page: PageQuery = {}): Promise<Page<RideRow>> {
    const limit = pageLimit(page);
    const rows = await db.all<RideRow>(
        `${SELECT_RIDE} WHERE r.${column} = ? AND (?::int IS NULL OR r.id < ?) ORDER BY r.id DESC LIMIT ?`,
        userId,
        page.cursor ?? null,
        page.cursor ?? null,
        limit + 1
    );
    return toPage(rows, limit);
}

export async function list({ status = "", ...page }: { status?: RideStatus | "" } & PageQuery = {}): Promise<Page<RideRow>> {
    const limit = pageLimit({ limit: 100, ...page });
    const rows = await db.all<RideRow>(
        `${SELECT_RIDE} WHERE (? = '' OR r.status = ?) AND (?::int IS NULL OR r.id < ?) ORDER BY r.id DESC LIMIT ?`,
        status,
        status,
        page.cursor ?? null,
        page.cursor ?? null,
        limit + 1
    );
    return toPage(rows, limit);
}

export interface EarningsBucket {
    trips: number;
    amount: number;
}

export async function earnings(driverId: number): Promise<{ today: EarningsBucket; week: EarningsBucket; total: EarningsBucket }> {
    // Completed trips' fares plus cancellation fees from riders who cancelled after the driver arrived.
    // `ended` is when the ride finished either way; "today" is the day in India.
    const sum = async (where: string) =>
        (await db.one<EarningsBucket>(
            `SELECT COALESCE(SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END), 0) AS trips,
                    COALESCE(SUM(CASE WHEN status = 'completed' THEN fare ELSE cancellation_fee END), 0) AS amount
             FROM (SELECT status, fare, cancellation_fee, COALESCE(completed_at, cancelled_at) AS ended FROM rides
                   WHERE driver_id = ? AND (status = 'completed' OR (status = 'cancelled' AND cancellation_fee > 0))) AS finished
             WHERE 1 = 1 ${where}`,
            driverId
        ))!;
    const [today, week, total] = await Promise.all([
        sum("AND left(datetime(ended, '+330 minutes'), 10) = left(datetime('now', '+330 minutes'), 10)"),
        sum("AND ended >= datetime('now', '-7 days')"),
        sum("")
    ]);
    return { today, week, total };
}

/** Rider totals for the admin user page. */
export async function riderSummary(riderId: number): Promise<{ rides: number; completed: number; cancelled: number; spent: number }> {
    return (await db.one<{ rides: number; completed: number; cancelled: number; spent: number }>(
        `SELECT COUNT(*) AS rides,
                COALESCE(SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END), 0) AS completed,
                COALESCE(SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END), 0) AS cancelled,
                COALESCE(SUM(CASE WHEN status = 'completed' THEN fare END), 0) AS spent
         FROM rides WHERE rider_id = ?`,
        riderId
    ))!;
}

/** Cheap summary of a user's rides; changes whenever any of them changes. */
export async function versionSum(userId: number): Promise<{ n: number; v: number }> {
    return (await db.one<{ n: number; v: number }>(
        "SELECT COUNT(*) AS n, COALESCE(SUM(version), 0) AS v FROM rides WHERE rider_id = ? OR driver_id = ?",
        userId,
        userId
    ))!;
}

export async function stats(): Promise<Record<string, number>> {
    const one = async (sql: string) => Number(Object.values((await db.one<Record<string, number>>(sql))!)[0]);
    const [
        users,
        riders,
        drivers,
        pendingDrivers,
        onlineDrivers,
        activeRides,
        ridesToday,
        completedRides,
        fares,
        paymentsReceived,
        paymentsPending,
        cashCollected,
        refunded,
        cancelledRides,
        avgFare,
        avgDistanceKm
    ] = await Promise.all([
        one("SELECT COUNT(*) FROM users"),
        one("SELECT COUNT(*) FROM users WHERE role = 'rider'"),
        one("SELECT COUNT(*) FROM drivers WHERE verification_status = 'approved'"),
        one("SELECT COUNT(*) FROM drivers WHERE verification_status = 'pending'"),
        one("SELECT COUNT(*) FROM drivers WHERE is_online = 1"),
        one(`SELECT COUNT(*) FROM rides WHERE status IN (${ACTIVE_SQL})`),
        one("SELECT COUNT(*) FROM rides WHERE left(requested_at, 10) = left(datetime('now'), 10)"),
        one("SELECT COUNT(*) FROM rides WHERE status = 'completed'"),
        one("SELECT COALESCE(SUM(fare), 0) FROM rides WHERE status = 'completed'"),
        one("SELECT COALESCE(SUM(amount), 0) FROM payments WHERE status = 'succeeded'"),
        one("SELECT COALESCE(SUM(amount), 0) FROM payments WHERE status IN ('pending', 'failed')"),
        one("SELECT COALESCE(SUM(amount), 0) FROM payments WHERE status = 'succeeded' AND method = 'cash'"),
        one("SELECT COALESCE(SUM(amount), 0) FROM payments WHERE status = 'refunded'"),
        one("SELECT COUNT(*) FROM rides WHERE status = 'cancelled'"),
        one("SELECT COALESCE(AVG(fare), 0) FROM rides WHERE status = 'completed'"),
        one("SELECT COALESCE(AVG(distance_km), 0) FROM rides WHERE status = 'completed'")
    ]);
    return {
        users,
        riders,
        drivers,
        pendingDrivers,
        onlineDrivers,
        activeRides,
        ridesToday,
        completedRides,
        fares,
        paymentsReceived,
        paymentsPending,
        cashCollected,
        refunded,
        cancelledRides,
        avgFare: Math.round(avgFare!),
        avgDistanceKm: Math.round(avgDistanceKm! * 10) / 10
    };
}

export interface DayTrend {
    day: string;
    trips: number;
    completed: number;
    cancelled: number;
    fares: number;
}

/** Trips and completed fares for each of the last `days` days (oldest first, empty days included). */
export async function trend(days = 7): Promise<DayTrend[]> {
    const rows = await db.all<DayTrend>(
        `SELECT left(requested_at, 10) AS day, COUNT(*) AS trips,
                SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed,
                SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled,
                COALESCE(SUM(CASE WHEN status = 'completed' THEN fare END), 0) AS fares
         FROM rides WHERE left(requested_at, 10) >= left(datetime('now', ?), 10) GROUP BY day`,
        `-${days - 1} days`
    );
    const byDay = new Map(rows.map((row) => [row.day, row]));
    return Array.from({ length: days }, (_, index) => {
        const day = new Date(Date.now() - (days - 1 - index) * 86_400_000).toISOString().slice(0, 10);
        return byDay.get(day) ?? { day, trips: 0, completed: 0, cancelled: 0, fares: 0 };
    });
}
