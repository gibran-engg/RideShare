/**
 * Deletes the local database and uploaded documents so a demo starts clean.
 * Run `npm run db:reset`, which also reloads the demo accounts.
 * It clears the local PGlite database only; it never touches a server named by DATABASE_URL.
 */
import fs from "node:fs";
import config from "../src/config.ts";

if (config.isProduction) {
    console.error("Refusing to reset data in production.");
    process.exit(1);
}
if (config.database.url) {
    console.error(
        "DATABASE_URL is set, so the data lives on that server and this script will not touch it. Empty DATABASE_URL (or remove it) to reset the local database."
    );
    process.exit(1);
}

if (config.database.path !== ":memory:") {
    try {
        fs.rmSync(config.database.path, { recursive: true, force: true });
    } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code === "EBUSY" || code === "EPERM") {
            console.error(`${config.database.path} is in use. Stop the servers (Ctrl+C in the "npm run dev" terminal) and try again.`);
            process.exit(1);
        }
        throw err;
    }
}
fs.rmSync(config.uploadDir, { recursive: true, force: true });
console.log("Cleared the database and uploaded documents.");
