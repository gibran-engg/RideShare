/**
 * The API, the admin site and (when enabled) the dev sign-in, together in ONE process, each on its own port.
 * `npm run dev` runs this. They share a process because the local database (PGlite) belongs to one process at a time;
 * with a real Postgres (DATABASE_URL) separate processes would work too, and `src/api/main.ts` and
 * `src/admin/server.ts` can still be started on their own.
 */
import config from "../config.ts";
import * as db from "../db/index.ts";
import adminApp from "../admin/server.ts";
import { shutdownOn, start as startApi } from "../api/main.ts";

// Connects and migrates before anything listens, so a wrong DATABASE_URL is reported once, up front.
const engine = await db.ready();
console.log(`Database: ${engine === "postgres" ? "Postgres server (DATABASE_URL)" : `PGlite, local files in ${config.database.path}`}`);

const api = await startApi(config.ports.api);
console.log(`RideShare API running at ${config.urls.api} (live updates on /ws, docs at ${config.urls.api}/docs)`);

adminApp.listen(config.ports.admin, "0.0.0.0", () => console.log(`RideShare Admin app running at ${config.urls.admin}`));

if (config.oauth.mock.enabled) {
    const { default: mockOAuth } = await import("./mock-oauth.ts");
    mockOAuth.listen(config.ports.mockOAuth, "0.0.0.0", () => console.log(`Dev OAuth provider running at ${config.urls.mockOAuth}`));
}

shutdownOn(api);
