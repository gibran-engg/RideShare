/**
 * Puts a backup back as the live database: `npm run db:restore -- <backup file>` (or `latest`).
 * Stop the server first. The database it replaces is kept beside it, so this can be undone.
 */
import path from "node:path";
import config from "../src/config.ts";
import * as backup from "../src/db/backup.ts";

const arg = process.argv[2];
if (!arg) {
    const items = backup.list(config.backup.dir);
    console.error("Usage: npm run db:restore -- <backup file | latest>");
    console.error(
        items.length
            ? `Backups in ${config.backup.dir}:\n${items.map((item) => `  ${item.name}`).join("\n")}`
            : `No backups in ${config.backup.dir}.`
    );
    process.exit(1);
}

const file = arg === "latest" ? backup.list(config.backup.dir)[0]?.file : path.resolve(arg);
if (!file) {
    console.error(`No backups in ${config.backup.dir}.`);
    process.exit(1);
}

try {
    const result = backup.restore(file, config.databasePath);
    console.log(`Restored ${file} (schema version ${result.schemaVersion}) to ${config.databasePath}.`);
    if (result.replaced) console.log(`The database it replaced is at ${result.replaced}.`);
    console.log("Start the server again. Migrations for newer code apply automatically.");
} catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    console.error(
        code === "EBUSY" || code === "EPERM" ? `${config.databasePath} is in use. Stop the server and try again.` : (err as Error).message
    );
    process.exit(1);
}
