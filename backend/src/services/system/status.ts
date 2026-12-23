import fs from "node:fs";
import config from "../../config.ts";
import * as db from "../../db/index.ts";
import * as metrics from "../../shared/metrics.ts";
import type { MetricsSnapshot } from "../../shared/metrics.ts";

/**
 * The API's heartbeat. The sweeper calls publish() every few seconds with what it just did; the
 * snapshot lands in the database so that the readiness check, and the admin dashboard (which can be
 * a different process), can see that the API is alive and how it is doing.
 */
export interface SweepSummary {
    at: number;
    driversOffline: number;
    ridesReleased: number;
    requestsExpired: number;
}

export interface ApiStatus {
    pid: number;
    publishedAt: number;
    lastSweep: SweepSummary | null;
    metrics: MetricsSnapshot;
}

const KEY = "api";
let lastSweep: SweepSummary | null = null;

export function publish(sweep?: Omit<SweepSummary, "at">): void {
    if (sweep) lastSweep = { at: Date.now(), ...sweep };
    const status: ApiStatus = { pid: process.pid, publishedAt: Date.now(), lastSweep, metrics: metrics.snapshot() };
    db.get()
        .prepare(
            `INSERT INTO system_status (key, value, updated_at) VALUES (?, ?, ?)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
        )
        .run(KEY, JSON.stringify(status), status.publishedAt);
}

export function read(): ApiStatus | null {
    const row = db.get().prepare("SELECT value FROM system_status WHERE key = ?").get(KEY) as { value: string } | undefined;
    return row ? (JSON.parse(row.value) as ApiStatus) : null;
}

/** The heartbeat is stale after this long without one (the sweep runs every `sweepSeconds`). */
export function staleAfterMs(): number {
    return Math.max(60, config.dispatch.sweepSeconds * 4) * 1000;
}

export interface Readiness {
    ready: boolean;
    database: "ok" | "unavailable";
    sweeper: "ok" | "stale" | "unknown";
}

/**
 * Ready means: the database answers, and the background sweeper (which expires stuck requests and
 * frees rides from vanished drivers) has run recently. Liveness (/health) only says the process is up.
 */
export function readiness(now = Date.now()): Readiness {
    try {
        db.get().prepare("SELECT 1").get();
    } catch {
        return { ready: false, database: "unavailable", sweeper: "unknown" };
    }
    const status = read();
    const sweeper = !status ? "unknown" : now - status.publishedAt <= staleAfterMs() ? "ok" : "stale";
    return { ready: sweeper === "ok", database: "ok", sweeper };
}

/** Size of the database file (and its write-ahead log) in bytes, for the dashboard. */
export function databaseBytes(): number | null {
    if (config.databasePath === ":memory:") return null;
    let total = 0;
    for (const file of [config.databasePath, `${config.databasePath}-wal`]) {
        try {
            total += fs.statSync(file).size;
        } catch {
            // No such file (yet).
        }
    }
    return total;
}
