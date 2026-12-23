import config from "../../config.ts";
import { log } from "../../shared/logger.ts";
import * as backups from "../system/backups.ts";
import * as status from "../system/status.ts";
import * as drivers from "../drivers/service.ts";
import * as rides from "../rides/service.ts";
import * as repo from "../rides/repository.ts";

/**
 * Housekeeping that keeps the marketplace honest when people simply disappear:
 *
 * - A driver whose app stopped reporting a position (closed tab, lost signal) is taken offline, so
 *   riders stop seeing a cab that isn't there. If they had accepted a ride that hasn't started, it
 *   goes back to the queue for another driver. A trip already in progress is left alone.
 * - A ride request nobody took within the limit is cancelled, so the rider can try again.
 *
 * Runs on a timer in the API process; `sweep()` can also be called directly (tests do).
 */
export interface SweepResult {
    driversOffline: number;
    ridesReleased: number;
    requestsExpired: number;
}

export function sweep(): SweepResult {
    const result: SweepResult = { driversOffline: 0, ridesReleased: 0, requestsExpired: 0 };

    for (const driverId of drivers.staleOnlineIds()) {
        const active = repo.activeFor("driver_id", driverId);
        if (active?.status === "in_progress") continue;
        const released = Boolean(active && rides.releaseFromLostDriver(active.id));
        if (released) result.ridesReleased++;
        drivers.goOfflineStale(driverId);
        result.driversOffline++;
        // Visible in the host's logs, so "why did my driver go offline?" has an answer.
        log("info", `Dispatch: driver ${driverId} taken offline (no position for ${config.dispatch.driverFreshSeconds}s)`, {
            driverId,
            rideReleased: released ? active!.id : null
        });
    }

    result.requestsExpired = rides.expireUnansweredRequests();
    return result;
}

/** Starts the periodic sweep. Returns a function that stops it. */
export function startSweeper(): () => void {
    const beat = () => {
        try {
            status.publish(sweep());
        } catch (err) {
            // No heartbeat this time: if it keeps failing, /health/ready turns unready.
            console.error("Dispatch sweep failed:", (err as Error).message);
        }
        // Separate from the sweep: a failed backup must not stop the heartbeat, and it is reported on its own.
        try {
            backups.runIfDue();
        } catch (err) {
            console.error("Backup failed:", (err as Error).message);
        }
    };
    // Heartbeat straight away, so a fresh start is ready without waiting a whole interval.
    try {
        status.publish();
    } catch (err) {
        console.error("Could not publish status:", (err as Error).message);
    }
    try {
        backups.runIfDue();
    } catch (err) {
        console.error("Backup failed:", (err as Error).message);
    }
    const timer = setInterval(beat, config.dispatch.sweepSeconds * 1000);
    timer.unref();
    return () => clearInterval(timer);
}
