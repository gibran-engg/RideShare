import config from "../../config.ts";
import * as db from "../../db/index.ts";
import { AppError } from "../../shared/errors.ts";
import { bus } from "../../shared/events.ts";
import * as repo from "./repository.ts";
import * as ridesRepo from "../rides/repository.ts";
import type { Page, PageQuery, PaymentMethod, PaymentRow, RideRow } from "../../shared/types.ts";
import * as audit from "../audit/audit.ts";
import { getGateway } from "./gateway.ts";

/**
 * Payments are a placeholder: cash is collected by the driver at the end of the trip, card and
 * UPI go through the configured gateway (a test-mode mock for now).
 */

/** Admin view: the payment of any ride. */
export const ofRide = repo.forRide;

function announce(payment: PaymentRow, actorId: number | null): Promise<void> {
    return bus.emit("payment.updated", {
        paymentId: payment.id,
        rideId: payment.ride_id,
        riderId: payment.rider_id,
        driverId: payment.driver_id,
        status: payment.status,
        amount: payment.amount,
        method: payment.method,
        actorId
    });
}

/** Called inside the ride-completion transaction. Returns the payment so the caller can announce it. */
export async function openForCompletedRide(ride: RideRow): Promise<PaymentRow> {
    const isCash = ride.payment_method === "cash";
    const id = await repo.insert({
        rideId: ride.id,
        riderId: ride.rider_id,
        driverId: ride.driver_id,
        amount: ride.fare,
        currency: config.payments.currency,
        method: ride.payment_method,
        status: isCash ? "succeeded" : "pending",
        provider: isCash ? "cash" : getGateway().name
    });
    await ridesRepo.setPaymentStatus(ride.id, isCash ? "paid" : "pending");
    const payment = (await repo.get(id))!;
    // Announced inside the ride-completion transaction; subscribers only write to other tables.
    await announce(payment, ride.driver_id);
    return payment;
}

/** The payment of a ride the user took part in. */
export async function forRide(rideId: number, userId: number): Promise<PaymentRow | null> {
    const ride = await ridesRepo.get(rideId);
    if (!ride || (ride.rider_id !== userId && ride.driver_id !== userId)) throw new AppError("RIDE_NOT_FOUND", "Ride not found.");
    return repo.forRide(rideId);
}

/** Where the gateway may send the rider back to: the web app only (no open redirects). */
function safeReturnUrl(value: string | undefined, rideId: number): string {
    const fallback = `${config.urls.web}/trips/${rideId}`;
    if (!value) return fallback;
    try {
        const url = new URL(value);
        return url.origin === new URL(config.urls.web).origin ? url.href : fallback;
    } catch {
        return fallback;
    }
}

export async function checkout(
    rideId: number,
    riderId: number,
    { method, returnUrl, baseUrl }: { method: Exclude<PaymentMethod, "cash">; returnUrl?: string; baseUrl: string }
): Promise<{ payment: PaymentRow; checkoutUrl: string }> {
    if (!config.payments.onlineEnabled) throw new AppError("VALIDATION_FAILED", "Card and UPI payments aren't available yet.");
    const ride = await ridesRepo.get(rideId);
    if (!ride || ride.rider_id !== riderId) throw new AppError("RIDE_NOT_FOUND", "Ride not found.");
    const payment = await repo.forRide(rideId);
    if (!payment) throw new AppError("PAYMENT_NOT_FOUND", "This ride has nothing to pay yet. Payment opens when the trip ends.");
    if (payment.status !== "pending" && payment.status !== "failed") {
        throw new AppError(
            "PAYMENT_STATE_CONFLICT",
            payment.status === "succeeded" ? "This ride is already paid." : "This payment can't be changed."
        );
    }

    const session = getGateway().createCheckout({
        paymentId: payment.id,
        amount: payment.amount,
        currency: payment.currency,
        method,
        description: `RideShare trip #${ride.id}: ${ride.pickup_name} to ${ride.drop_name}`,
        returnUrl: safeReturnUrl(returnUrl, ride.id),
        baseUrl
    });
    await db.transaction(async () => {
        await repo.setProviderRef(payment.id, session.id, method);
        await ridesRepo.setPaymentStatus(ride.id, "pending");
    });
    return { payment: (await repo.get(payment.id))!, checkoutUrl: session.url };
}

/**
 * Signed result from the gateway. Idempotent: providers retry webhooks, and a repeated or
 * out-of-date event leaves the payment unchanged.
 */
export async function handleWebhook(rawBody: string, signature: string | undefined): Promise<PaymentRow> {
    const event = getGateway().verifyWebhook(rawBody, signature);
    if (!event) throw new AppError("UNAUTHENTICATED", "Invalid webhook signature.");
    const payment = await repo.byProviderRef(event.sessionId);
    if (!payment) throw new AppError("PAYMENT_NOT_FOUND", "Unknown checkout session.");

    const changed = await db.transaction(async () => {
        const ok = await repo.updateStatus(
            payment.id,
            ["pending"],
            event.outcome,
            event.outcome === "failed" ? event.reason || "Payment failed" : null
        );
        if (ok) await ridesRepo.setPaymentStatus(payment.ride_id, event.outcome === "succeeded" ? "paid" : "failed");
        return ok;
    });
    const updated = (await repo.get(payment.id))!;
    if (changed) await announce(updated, payment.rider_id);
    return updated;
}

export async function refund(paymentId: number, adminId: number, reason: string): Promise<PaymentRow> {
    const payment = await repo.get(paymentId);
    if (!payment) throw new AppError("PAYMENT_NOT_FOUND", "Payment not found.");
    if (payment.status !== "succeeded") throw new AppError("PAYMENT_STATE_CONFLICT", "Only completed payments can be refunded.");

    if (payment.provider !== "cash") getGateway().refund(payment);
    await db.transaction(async () => {
        if (!(await repo.updateStatus(payment.id, ["succeeded"], "refunded", reason))) {
            throw new AppError("PAYMENT_STATE_CONFLICT", "Only completed payments can be refunded.");
        }
        await ridesRepo.setPaymentStatus(payment.ride_id, "refunded");
    });
    await audit.log(adminId, "payment.refund", "payment", payment.id, { reason, amount: payment.amount });
    const updated = (await repo.get(payment.id))!;
    await announce(updated, adminId);
    return updated;
}

export function forUser(userId: number, role: "rider" | "driver" | null, page: PageQuery = {}): Promise<Page<PaymentRow>> {
    return repo.listFor(role === "driver" ? "driver_id" : "rider_id", userId, page);
}

export function all(page: PageQuery = {}): Promise<Page<PaymentRow>> {
    return repo.listFor(null, null, page);
}
