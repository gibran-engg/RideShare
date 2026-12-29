import type { NextFunction, Request, Response } from "express";
import { log, logEveryRequest } from "../../shared/logger.ts";
import * as metrics from "../../shared/metrics.ts";

// Slower than this is worth a line even while developing. A database on another continent answers in a few hundred
// milliseconds, so this is a second: slow is information (info), not a fault, and only failures are warnings.
const SLOW_MS = 1000;

/**
 * Times every request. Feeds the counters behind the admin "System health" card, and writes the log line:
 * method, route pattern (not the raw URL, so /rides/12 and /rides/13 are one route), status, milliseconds,
 * the request id that is also sent back in X-Request-Id, and who asked.
 */
export function requestLog(req: Request, res: Response, next: NextFunction): void {
    const started = process.hrtime.bigint();
    res.once("finish", () => {
        const ms = Number(process.hrtime.bigint() - started) / 1e6;
        const route = typeof res.locals.route === "string" ? res.locals.route : "(no route)";
        metrics.record(`${req.method} ${route}`, res.statusCode, ms);

        const isHealthCheck = req.path.endsWith("/health") || req.path.endsWith("/health/ready");
        const worthALine = logEveryRequest ? !isHealthCheck : res.statusCode >= 400 || ms >= SLOW_MS;
        if (!worthALine) return;
        log(res.statusCode >= 500 ? "error" : res.statusCode >= 400 ? "warn" : "info", `${req.method} ${req.originalUrl.split("?")[0]}`, {
            requestId: req.requestId,
            route,
            status: res.statusCode,
            ms: Math.round(ms),
            userId: req.user?.id ?? null
        });
    });
    next();
}
