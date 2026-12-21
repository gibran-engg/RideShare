import config from "../../config.ts";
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
        if (active && rides.releaseFromLostDriver(active.id)) result.ridesReleased++;
        drivers.goOfflineStale(driverId);
        result.driversOffline++;
    }

    result.requestsExpired = rides.expireUnansweredRequests();
    return result;
}

/** Starts the periodic sweep. Returns a function that stops it. */
export function startSweeper(): () => void {
    const timer = setInterval(() => {
        try {
            sweep();
        } catch (err) {
            console.error("Dispatch sweep failed:", (err as Error).message);
        }
    }, config.dispatch.sweepSeconds * 1000);
    timer.unref();
    return () => clearInterval(timer);
}
