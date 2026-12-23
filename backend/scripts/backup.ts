/**
 * Backs up the database now: `npm run db:backup`. Safe while the server is running.
 * Copies go to BACKUP_DIR (default data/backups); the newest BACKUP_KEEP (7) are kept.
 */
import config from "../src/config.ts";
import * as db from "../src/db/index.ts";
import * as backups from "../src/services/system/backups.ts";

db.open();
const made = backups.run();
db.close();
console.log(`Backed up to ${made.file} (${made.bytes} bytes, schema version verified).`);
console.log(`Backups are in ${config.backup.dir}. Uploaded documents (${config.uploadDir}) are not part of them.`);
