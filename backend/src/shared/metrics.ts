/**
 * What the API can say about its own health without any monitoring service: how many requests it
 * served, how many failed, and how long they took. Kept in memory (a restart starts fresh) and
 * published to the database by the sweeper so the admin dashboard and the readiness check can read it.
 */
const WINDOW = 1000;
const MAX_ROUTES = 60;

interface RouteStats {
    count: number;
    totalMs: number;
    maxMs: number;
}

const startedAt = Date.now();
const recent: number[] = [];
const routes = new Map<string, RouteStats>();
const totals = { requests: 0, clientErrors: 0, serverErrors: 0 };
const gauges = { wsClients: 0 };

export function record(route: string, status: number, ms: number): void {
    totals.requests += 1;
    if (status >= 500) totals.serverErrors += 1;
    else if (status >= 400) totals.clientErrors += 1;

    recent.push(ms);
    if (recent.length > WINDOW) recent.shift();

    let stats = routes.get(route);
    if (!stats && routes.size < MAX_ROUTES) {
        stats = { count: 0, totalMs: 0, maxMs: 0 };
        routes.set(route, stats);
    }
    if (stats) {
        stats.count += 1;
        stats.totalMs += ms;
        stats.maxMs = Math.max(stats.maxMs, ms);
    }
}

export function setGauge(name: keyof typeof gauges, value: number): void {
    gauges[name] = value;
}

/** The value below which `fraction` of the sorted samples fall (0.95 = the slowest 1 in 20 starts here). */
export function percentile(samples: number[], fraction: number): number {
    if (!samples.length) return 0;
    const sorted = [...samples].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1)]!;
}

export interface MetricsSnapshot {
    startedAt: number;
    uptimeSeconds: number;
    requests: number;
    clientErrors: number;
    serverErrors: number;
    p50Ms: number;
    p95Ms: number;
    wsClients: number;
    slowestRoutes: { route: string; count: number; avgMs: number; maxMs: number }[];
}

export function snapshot(routeLimit = 5): MetricsSnapshot {
    const slowestRoutes = [...routes.entries()]
        .map(([route, stats]) => ({
            route,
            count: stats.count,
            avgMs: Math.round(stats.totalMs / stats.count),
            maxMs: Math.round(stats.maxMs)
        }))
        .sort((a, b) => b.avgMs - a.avgMs)
        .slice(0, routeLimit);
    return {
        startedAt,
        uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
        ...totals,
        p50Ms: Math.round(percentile(recent, 0.5)),
        p95Ms: Math.round(percentile(recent, 0.95)),
        wsClients: gauges.wsClients,
        slowestRoutes
    };
}

/** For tests. */
export function reset(): void {
    recent.length = 0;
    routes.clear();
    totals.requests = totals.clientErrors = totals.serverErrors = 0;
}
