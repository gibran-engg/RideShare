import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

/**
 * Backups and restores of the SQLite database.
 *
 * A backup is `VACUUM INTO`: SQLite writes a complete, consistent copy of the database as of one
 * moment, even while the API keeps serving requests (the write-ahead log is folded in). Copying the
 * .db file by hand while the server runs can miss the -wal file and silently lose recent rides.
 *
 * What a backup does not cover: uploaded documents (data/uploads), and anything if the copy sits on
 * the same disk that dies. Send BACKUP_DIR somewhere else for that.
 */

const NAME = /^(rideshare|pre-migration)-.*\.db$/;

export interface BackupFile {
    file: string;
    name: string;
    bytes: number;
    modifiedAt: number;
}

/** "20261222-134501", sortable and safe in a file name. */
function stamp(date = new Date()): string {
    return date
        .toISOString()
        .replace(/\.\d+Z$/, "")
        .replace(/[-:]/g, "")
        .replace("T", "-");
}

/** Whether a file is a healthy SQLite database: opens, passes SQLite's own integrity check, has a schema. */
export function verify(file: string): { ok: boolean; reason?: string; schemaVersion?: number } {
    let conn: DatabaseSync | undefined;
    try {
        conn = new DatabaseSync(file, { readOnly: true });
        const check = (conn.prepare("PRAGMA integrity_check").all() as { integrity_check: string }[]).map((row) => row.integrity_check);
        if (check.length !== 1 || check[0] !== "ok")
            return { ok: false, reason: `integrity check failed: ${check.slice(0, 3).join("; ")}` };
        const version = (conn.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
        if (version < 1) return { ok: false, reason: "no RideShare schema (an empty or foreign database)" };
        return { ok: true, schemaVersion: version };
    } catch (err) {
        return { ok: false, reason: (err as Error).message };
    } finally {
        conn?.close();
    }
}

/** Copies the live database into `dir` under `<prefix>-<time>.db`. The copy appears only once it is complete and verified. */
export function snapshot(source: DatabaseSync, dir: string, prefix = "rideshare"): BackupFile {
    fs.mkdirSync(dir, { recursive: true });
    const name = `${prefix}-${stamp()}.db`;
    const final = path.join(dir, name);
    const partial = `${final}.partial`;
    fs.rmSync(partial, { force: true });
    try {
        // VACUUM INTO takes the target as a string literal.
        source.exec(`VACUUM INTO '${partial.replaceAll("'", "''")}'`);
        const result = verify(partial);
        if (!result.ok) throw new Error(`The new backup is not usable (${result.reason}).`);
        fs.renameSync(partial, final);
    } catch (err) {
        fs.rmSync(partial, { force: true });
        throw err;
    }
    const stat = fs.statSync(final);
    return { file: final, name, bytes: stat.size, modifiedAt: stat.mtimeMs };
}

/** Backups in `dir`, newest first. */
export function list(dir: string): BackupFile[] {
    if (!fs.existsSync(dir)) return [];
    return fs
        .readdirSync(dir)
        .filter((name) => NAME.test(name))
        .map((name) => {
            const file = path.join(dir, name);
            const stat = fs.statSync(file);
            return { file, name, bytes: stat.size, modifiedAt: stat.mtimeMs };
        })
        .sort((a, b) => b.modifiedAt - a.modifiedAt || b.name.localeCompare(a.name));
}

/** Deletes all but the newest `keep` regular backups (pre-migration ones are pruned separately, the same way). */
export function prune(dir: string, keep: number): string[] {
    const removed: string[] = [];
    for (const prefix of ["rideshare-", "pre-migration-"]) {
        for (const backup of list(dir)
            .filter((item) => item.name.startsWith(prefix))
            .slice(keep)) {
            fs.rmSync(backup.file, { force: true });
            removed.push(backup.name);
        }
    }
    return removed;
}

/**
 * Puts a backup in place as the live database. The server must be stopped (it holds the file open).
 * The database it replaces is kept next to it as `<name>.before-restore-<time>`, so a restore can be undone.
 */
export function restore(backupFile: string, target: string): { replaced: string | null; schemaVersion: number } {
    const result = verify(backupFile);
    if (!result.ok) throw new Error(`${backupFile} can't be restored: ${result.reason}`);

    fs.mkdirSync(path.dirname(target), { recursive: true });
    let replaced: string | null = null;
    if (fs.existsSync(target)) {
        replaced = `${target}.before-restore-${stamp()}`;
        fs.renameSync(target, replaced);
    }
    // A leftover write-ahead log from the old database would be replayed onto the restored one.
    for (const suffix of ["-wal", "-shm"]) fs.rmSync(`${target}${suffix}`, { force: true });
    fs.copyFileSync(backupFile, target);
    return { replaced, schemaVersion: result.schemaVersion! };
}
