/**
 * Removes the `test_*` schemas that `npm run test:postgres` leaves behind on the server named by DATABASE_URL.
 * Only schemas whose names start with `test_` are touched.
 */
import * as db from "../src/db/index.ts";

await db.ready();
const schemas = await db.all<{ schema_name: string }>(
    "SELECT schema_name FROM information_schema.schemata WHERE schema_name LIKE 'test\\_%'"
);
for (const { schema_name } of schemas) {
    await db.exec(`DROP SCHEMA "${schema_name}" CASCADE`);
    console.log(`dropped ${schema_name}`);
}
if (!schemas.length) console.log("no test schemas found");
await db.close();
