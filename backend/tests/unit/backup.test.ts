import "../helpers/env.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import config from "../../src/config.ts";
import * as backup from "../../src/db/backup.ts";
import * as db from "../../src/db/index.ts";
import * as backups from "../../src/services/system/backups.ts";

/** Backups you have never restored are a hope, not a backup: these tests restore them. */

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "rideshare-backup-"));

/** A real file database in WAL mode (like production), migrated, with some rides in it. */
function makeDatabase(dir: string, name = "live.db", upTo = Infinity): { conn: DatabaseSync; file: string } {
    const file = path.join(dir, name);
    const conn = new DatabaseSync(file);
    conn.exec("PRAGMA journal_mode = WAL");
    if (upTo === Infinity) db.migrate(conn);
    else {
        for (const m of db.migrationFiles().filter((m) => m.version <= upTo)) {
            conn.exec(fs.readFileSync(m.file, "utf8"));
            conn.exec(`PRAGMA user_version = ${m.version}`);
        }
    }
    conn.exec("INSERT INTO users (email, name, role) VALUES ('rider@example.test', 'Asha', 'rider')");
    return { conn, file };
}

const names = (conn: DatabaseSync) => (conn.prepare("SELECT name FROM users").all() as { name: string }[]).map((row) => row.name);

test("a backup taken while the server runs contains the latest writes; copying the .db file by hand does not", () => {
    const dir = tmp();
    const { conn, file } = makeDatabase(dir);
    // Nothing has been folded from the write-ahead log into the main file yet.
    assert.ok(fs.statSync(`${file}-wal`).size > 0);

    const made = backup.snapshot(conn, path.join(dir, "backups"));
    const copy = new DatabaseSync(made.file, { readOnly: true });
    assert.deepEqual(names(copy), ["Asha"]);
    copy.close();

    // The naive way: copy only the main file. The users table doesn't even exist in it.
    fs.copyFileSync(file, path.join(dir, "naive.db"));
    const naive = new DatabaseSync(path.join(dir, "naive.db"), { readOnly: true });
    assert.throws(() => names(naive), /no such table|malformed/);
    naive.close();
    conn.close();
});

test("verify rejects garbage, a truncated database and an empty one", () => {
    const dir = tmp();
    const { conn } = makeDatabase(dir);
    const good = backup.snapshot(conn, dir).file;
    conn.close();
    assert.equal(backup.verify(good).ok, true);
    assert.ok(backup.verify(good).schemaVersion! >= 6);

    fs.writeFileSync(path.join(dir, "garbage.db"), "this is not a database at all");
    assert.equal(backup.verify(path.join(dir, "garbage.db")).ok, false);

    const bytes = fs.readFileSync(good);
    fs.writeFileSync(path.join(dir, "truncated.db"), bytes.subarray(0, Math.floor(bytes.length / 2)));
    assert.equal(backup.verify(path.join(dir, "truncated.db")).ok, false);

    new DatabaseSync(path.join(dir, "empty.db")).close();
    const empty = backup.verify(path.join(dir, "empty.db"));
    assert.equal(empty.ok, false);
    assert.match(empty.reason!, /no RideShare schema/);
});

test("restore brings back the data, keeps the database it replaced, and discards a stale write-ahead log", () => {
    const dir = tmp();
    const { conn, file } = makeDatabase(dir);
    const made = backup.snapshot(conn, path.join(dir, "backups"));

    // Disaster: after the backup, the data changes (a bad deploy deletes the riders).
    conn.exec("DELETE FROM users");
    conn.exec("INSERT INTO users (email, name, role) VALUES ('later@example.test', 'Written later', 'rider')");
    conn.close();
    fs.writeFileSync(`${file}-wal`, Buffer.from("stale"));

    const result = backup.restore(made.file, file);

    const restored = new DatabaseSync(file);
    assert.deepEqual(names(restored), ["Asha"]);
    restored.close();
    assert.ok(result.replaced && fs.existsSync(result.replaced), "the replaced database is kept, so a restore can be undone");
    const undone = new DatabaseSync(result.replaced!);
    assert.deepEqual(names(undone), ["Written later"]);
    undone.close();
});

test("restore refuses a bad backup and leaves the live database alone", () => {
    const dir = tmp();
    const { conn, file } = makeDatabase(dir);
    conn.close();
    fs.writeFileSync(path.join(dir, "bad.db"), "nope");
    assert.throws(() => backup.restore(path.join(dir, "bad.db"), file), /can't be restored/);
    const still = new DatabaseSync(file);
    assert.deepEqual(names(still), ["Asha"]);
    still.close();
});

test("pruning keeps the newest N and a failed backup leaves no half-written file", () => {
    const dir = tmp();
    const { conn } = makeDatabase(dir);
    const backupDir = path.join(dir, "backups");
    fs.mkdirSync(backupDir);
    for (let i = 0; i < 6; i++) {
        const file = path.join(backupDir, `rideshare-2026010${i}-000000.db`);
        fs.writeFileSync(file, "x");
        fs.utimesSync(file, new Date(2026, 0, i + 1), new Date(2026, 0, i + 1));
    }
    const removed = backup.prune(backupDir, 2);
    assert.equal(removed.length, 4);
    assert.deepEqual(
        backup.list(backupDir).map((item) => item.name),
        ["rideshare-20260105-000000.db", "rideshare-20260104-000000.db"]
    );

    // A target that can't be written: nothing is left behind.
    conn.close();
    const closed = new DatabaseSync(":memory:");
    closed.close();
    assert.throws(() => backup.snapshot(closed, backupDir));
    assert.deepEqual(
        fs.readdirSync(backupDir).filter((name) => name.endsWith(".partial")),
        []
    );
});

test("scheduled backups: one when none exists, none while the newest is fresh, another once it is old", () => {
    const dir = tmp();
    const saved = { ...config.backup };
    try {
        Object.assign(config.backup, { dir, everyHours: 6, keep: 2 });
        db.open();
        assert.equal(backups.status().newest, null);

        assert.ok(backups.runIfDue(), "first backup");
        assert.equal(backups.runIfDue(), null, "newest is fresh: no second one");
        assert.equal(backups.status().count, 1);

        const [only] = backup.list(dir);
        const old = new Date(Date.now() - 7 * 3600_000);
        fs.utimesSync(only!.file, old, old);
        assert.ok(backups.runIfDue(), "newest is 7 h old with a 6 h interval");

        Object.assign(config.backup, { everyHours: 0 });
        assert.equal(backups.runIfDue(), null, "off means off");
    } finally {
        Object.assign(config.backup, saved);
    }
});

test("migrating an existing database first saves a copy of it, and the copy is restorable", () => {
    const dir = tmp();
    const { conn, file } = makeDatabase(dir, "old.db", 4);
    conn.close();
    const backupDir = path.join(dir, "backups");

    // The real migrate script, in its own process, against a database one release behind.
    const output = execFileSync(
        "node",
        ["--disable-warning=ExperimentalWarning", path.join(import.meta.dirname, "../../scripts/migrate.ts")],
        {
            env: { ...process.env, DATABASE_PATH: file, BACKUP_DIR: backupDir },
            encoding: "utf8"
        }
    );
    assert.match(output, /saved a copy .* before migrating/);

    const [pre] = backup.list(backupDir);
    assert.match(pre!.name, /^pre-migration-v4-/);
    const before = new DatabaseSync(pre!.file, { readOnly: true });
    assert.equal((before.prepare("PRAGMA user_version").get() as { user_version: number }).user_version, 4);
    assert.deepEqual(names(before), ["Asha"]);
    before.close();

    const after = new DatabaseSync(file, { readOnly: true });
    assert.equal(
        (after.prepare("PRAGMA user_version").get() as { user_version: number }).user_version,
        db.migrationFiles().at(-1)!.version
    );
    after.close();

    // Up to date already: no new copy.
    execFileSync("node", ["--disable-warning=ExperimentalWarning", path.join(import.meta.dirname, "../../scripts/migrate.ts")], {
        env: { ...process.env, DATABASE_PATH: file, BACKUP_DIR: backupDir },
        encoding: "utf8"
    });
    assert.equal(backup.list(backupDir).length, 1);
});
