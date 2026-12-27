/** Applies pending database migrations (the apps also do this when they start). */
import * as db from "../src/db/index.ts";

const engine = await db.ready();
console.log(`Database (${engine}) is at schema version ${await db.schemaVersion()}.`);
await db.close();
