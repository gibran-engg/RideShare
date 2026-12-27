/**
 * One server for everything, for hosting behind a single public address (Render, Fly, Docker...):
 *
 *   /            the built web app (frontend/dist), with index.html for its client-side routes
 *   /api, /ws    the JSON API and its live updates (also /pay, and /docs outside production)
 *   /admin       the admin site
 *   /oauth       the dev sign-in with test accounts (only with DEMO_MODE=true, until Auth0 is configured)
 *
 * Set PUBLIC_URL (Render's own address is picked up automatically). In development, `npm run dev`
 * runs the same pieces on separate ports instead.
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import express from "express";
import type { Express } from "express";
import config, { basePath } from "./config.ts";
import * as db from "./db/index.ts";
import { webAppHeaders } from "./shared/security.ts";
import { isMain } from "./shared/is-main.ts";
import adminApp from "./admin/server.ts";
import apiApp from "./api/app.ts";
import { shutdownOn } from "./api/main.ts";
import * as realtime from "./api/core/realtime.ts";
import { startSweeper } from "./services/dispatch/service.ts";
import { seed } from "./dev/seed.ts";

/** Requests for these belong to the API, never to the web app's index.html. */
const API_PREFIXES = ["/api", "/pay", "/docs", "/ws"];

export async function createApp(): Promise<Express> {
    if (!config.singleHost) {
        throw new Error("Set PUBLIC_URL (for example https://rideshare.example.com) to run everything behind one address.");
    }
    // Connects and migrates now, so a wrong DATABASE_URL stops the server here, not on the first request.
    await db.ready();
    if (config.demoMode) {
        // The test sign-in lets anyone be anyone, admin included. Never run it on a database with real people in it.
        // (With real Auth0 sign-in there is no such door, so people who signed up are expected.)
        const real = (await db.one<{ n: number }>("SELECT COUNT(*) AS n FROM users WHERE email NOT LIKE '%@example.test'"))!;
        if (config.oauth.mock.enabled && real.n > 0) {
            throw new Error(
                `DEMO_MODE=true, but the database has ${real.n} account(s) that aren't @example.test. The demo sign-in would let anyone into them. Point DATABASE_URL at an empty database (or unset it to use the local demo database), or turn DEMO_MODE off.`
            );
        }
        await seed({ quiet: true });
    }

    const app = express();
    app.disable("x-powered-by");

    // The admin site and the dev sign-in set their own, stricter headers.
    app.use(basePath(config.urls.admin), adminApp);
    if (config.oauth.mock.enabled) {
        const { default: mockOAuth } = await import("./dev/mock-oauth.ts");
        app.use(basePath(config.urls.mockOAuth), mockOAuth);
    }

    app.use(webAppHeaders);

    const indexFile = path.join(config.webDist, "index.html");
    if (fs.existsSync(indexFile)) {
        // Built files have hashed names, so they can be cached for a long time.
        app.use("/assets", express.static(path.join(config.webDist, "assets"), { immutable: true, maxAge: "1y" }));
        app.use(express.static(config.webDist, { index: false, maxAge: "1h" }));
        app.use((req, res, next) => {
            const isApi = API_PREFIXES.some((prefix) => req.path === prefix || req.path.startsWith(`${prefix}/`));
            if ((req.method !== "GET" && req.method !== "HEAD") || isApi) return next();
            res.setHeader("Cache-Control", "no-cache");
            res.sendFile(indexFile);
        });
    } else {
        console.warn(`Web app not found at ${config.webDist} (run "npm run build" in frontend/). Serving the API and admin site only.`);
    }

    app.use(apiApp);
    return app;
}

export async function start(port: number = config.ports.api): Promise<http.Server> {
    const app = await createApp();
    const server = http.createServer(app);
    const wss = realtime.attach(server);
    const stopSweeper = startSweeper();
    server.on("close", () => {
        stopSweeper();
        wss.close();
    });
    return new Promise((resolve) => server.listen(port, "0.0.0.0", () => resolve(server)));
}

if (isMain(import.meta.url)) {
    const server = await start();
    shutdownOn(server);
    console.log(`RideShare running at ${config.urls.web} (admin: ${config.urls.admin}${config.demoMode ? ", demo mode" : ""})`);
}
