import * as db from "../../db/index.ts";
import type { Page, PageQuery, PaymentMethod, PaymentRow, PaymentStatus } from "../../shared/types.ts";
import { pageLimit, toPage } from "../../shared/pagination.ts";

const SELECT_PAYMENT = `
    SELECT p.*, rider.name AS rider_name, driver.name AS driver_name, r.pickup_name, r.drop_name
    FROM payments p
    JOIN rides r ON r.id = p.ride_id
    JOIN users rider ON rider.id = p.rider_id
    LEFT JOIN users driver ON driver.id = p.driver_id`;

export async function get(id: number): Promise<PaymentRow | null> {
    return (await db.one<PaymentRow>(`${SELECT_PAYMENT} WHERE p.id = ?`, id)) ?? null;
}

export async function forRide(rideId: number): Promise<PaymentRow | null> {
    return (await db.one<PaymentRow>(`${SELECT_PAYMENT} WHERE p.ride_id = ?`, rideId)) ?? null;
}

export async function byProviderRef(ref: string): Promise<PaymentRow | null> {
    return (await db.one<PaymentRow>(`${SELECT_PAYMENT} WHERE p.provider_ref = ?`, ref)) ?? null;
}

export interface NewPayment {
    rideId: number;
    riderId: number;
    driverId: number | null;
    amount: number;
    currency: string;
    method: PaymentMethod;
    status: PaymentStatus;
    provider: string;
}

export function insert(payment: NewPayment): Promise<number> {
    return db.insert(
        `INSERT INTO payments (ride_id, rider_id, driver_id, amount, currency, method, status, provider, paid_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, CASE WHEN ? = 'succeeded' THEN datetime('now') END)`,
        payment.rideId,
        payment.riderId,
        payment.driverId,
        payment.amount,
        payment.currency,
        payment.method,
        payment.status,
        payment.provider,
        payment.status
    );
}

export async function setProviderRef(id: number, ref: string, method: PaymentMethod): Promise<void> {
    await db.run(
        "UPDATE payments SET provider_ref = ?, method = ?, status = 'pending', failure_reason = NULL, updated_at = datetime('now') WHERE id = ?",
        ref,
        method,
        id
    );
}

/** Change status only if it is currently one of `from` (guards against out-of-order callbacks). */
export async function updateStatus(
    id: number,
    from: PaymentStatus[],
    to: PaymentStatus,
    failureReason: string | null = null
): Promise<boolean> {
    const stamp = to === "succeeded" ? ", paid_at = datetime('now')" : to === "refunded" ? ", refunded_at = datetime('now')" : "";
    const changed = await db.run(
        `UPDATE payments SET status = ?, failure_reason = ?, updated_at = datetime('now')${stamp}
         WHERE id = ? AND status IN (${from.map(() => "?").join(", ")})`,
        to,
        failureReason,
        id,
        ...from
    );
    return changed > 0;
}

export async function listFor(
    column: "rider_id" | "driver_id" | null,
    userId: number | null,
    page: PageQuery = {}
): Promise<Page<PaymentRow>> {
    const limit = pageLimit(page);
    const where = column ? `p.${column} = ?` : "?::int IS NULL";
    const rows = await db.all<PaymentRow>(
        `${SELECT_PAYMENT} WHERE ${where} AND (?::int IS NULL OR p.id < ?) ORDER BY p.id DESC LIMIT ?`,
        userId,
        page.cursor ?? null,
        page.cursor ?? null,
        limit + 1
    );
    return toPage(rows, limit);
}
