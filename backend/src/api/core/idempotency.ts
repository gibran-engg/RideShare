import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { AppError } from "../../shared/errors.ts";
import * as idempotency from "./idempotency-store.ts";

/**
 * Requests that are running right now, per user and key. A double tap sends the same request twice
 * within milliseconds, before the first one has finished and stored its response; without this the
 * second would run too (booking looks up a route first, which takes hundreds of milliseconds).
 * The second request waits for the first, then gets its stored response. One process only: a
 * deployment with several servers would need this lock in the database instead.
 */
const running = new Map<string, Promise<void>>();

/**
 * Idempotency-Key support (as in the Stripe/Razorpay APIs). The first response to a key is stored;
 * retrying with the same key returns it instead of running the request again, so a double tap or a
 * network retry never books two rides. Reusing a key for a different request is an error.
 */
export async function idempotent(req: Request, res: Response, next: NextFunction): Promise<void> {
    const key = req.get("idempotency-key");
    if (!key) return next();
    if (key.length > 100) return next(new AppError("VALIDATION_FAILED", "Idempotency-Key must be at most 100 characters."));

    const userId = req.user!.id;
    const route = `${req.method} ${req.baseUrl}${req.path}`;
    const requestHash = crypto
        .createHash("sha256")
        .update(`${route}\n${JSON.stringify(req.body ?? null)}`)
        .digest("hex");
    const slot = `${userId}:${key}`;

    // Wait for an identical request that is still running. If it failed without storing anything
    // (a server error), this one gets its turn.
    for (let waiting = running.get(slot); waiting; waiting = running.get(slot)) await waiting;

    // Claim the key until this request's response has been sent (or the connection dropped). This happens before any
    // await: with a real database server the lookup below takes a moment, and a twin arriving in that gap must find the claim.
    let release!: () => void;
    running.set(
        slot,
        new Promise<void>((resolve) => {
            release = resolve;
        })
    );
    const done = () => {
        running.delete(slot);
        release();
    };
    res.once("finish", done);
    res.once("close", done);

    let stored;
    try {
        stored = await idempotency.find(userId, key);
    } catch (err) {
        done();
        return next(err);
    }
    if (stored) {
        if (stored.route !== route || stored.request_hash !== requestHash) {
            return next(new AppError("IDEMPOTENCY_KEY_REUSED", "This Idempotency-Key was already used for a different request."));
        }
        res.setHeader("Idempotent-Replayed", "true");
        res.status(stored.status_code).type("application/json").send(stored.response_body);
        return;
    }

    // Capture the response; only definitive outcomes (not server errors) are remembered.
    const json = res.json.bind(res);
    res.json = (body: unknown) => {
        if (res.statusCode >= 500) return json(body);
        // Stored before the answer goes out, so a retry that arrives right after always finds it.
        void idempotency
            .save(userId, key, { route, request_hash: requestHash, status_code: res.statusCode, response_body: JSON.stringify(body) })
            .catch((err) => console.error("Could not store the idempotent response:", (err as Error).message))
            .then(() => json(body));
        return res;
    };
    next();
}
