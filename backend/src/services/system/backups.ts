import config from "../../config.ts";
import * as db from "../../db/index.ts";
import * as backup from "../../db/backup.ts";
import { log } from "../../shared/logger.ts";

/** Scheduled and on-demand backups of the live database. */

export interface BackupStatus {
    enabled: boolean;
    everyHours: number;
    dir: string;
    newest: backup.BackupFile | null;
    count: number;
}

export function status(): BackupStatus {
    const items = backup.list(config.backup.dir).filter((item) => item.name.startsWith("rideshare-"));
    return {
        enabled: config.backup.everyHours > 0,
        everyHours: config.backup.everyHours,
        dir: config.backup.dir,
        newest: items[0] ?? null,
        count: items.length
    };
}

/** Takes a backup now and trims the old ones. */
export function run(): backup.BackupFile {
    const made = backup.snapshot(db.get(), config.backup.dir);
    const removed = backup.prune(config.backup.dir, config.backup.keep);
    log("info", `Backup written: ${made.name} (${made.bytes} bytes)`, { backup: made.name, bytes: made.bytes, pruned: removed.length });
    return made;
}

/**
 * Called on every sweep: takes a backup when the newest one is older than the interval. It looks at the
 * files themselves, not at a timer, so a server that restarts often (a free host that sleeps) still backs up,
 * and one that restarts right after a backup doesn't make another.
 */
export function runIfDue(now = Date.now()): backup.BackupFile | null {
    if (config.backup.everyHours <= 0) return null;
    const { newest } = status();
    if (newest && now - newest.modifiedAt < config.backup.everyHours * 3600_000) return null;
    return run();
}
