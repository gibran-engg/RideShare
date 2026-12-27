import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = path.join(import.meta.dirname, "..", "..");

/**
 * Runs one statement against a database folder (PGlite) and returns its rows. For tests that start a server in another
 * process: the database belongs to one process at a time, so stop that server first, then look inside.
 */
export function queryFolder(folder: string, sql: string, ...params: unknown[]): Record<string, unknown>[] {
    const result = spawnSync(
        process.execPath,
        [
            "--input-type=module",
            "-e",
            `const db = await import("./src/db/index.ts");
             const rows = await db.all(process.env.Q_SQL, ...JSON.parse(process.env.Q_PARAMS));
             await db.close();
             console.log("ROWS:" + JSON.stringify(rows));`
        ],
        {
            cwd: ROOT,
            encoding: "utf8",
            env: {
                ...process.env,
                NODE_ENV: "development",
                DATABASE_URL: "",
                DATABASE_PATH: folder,
                Q_SQL: sql,
                Q_PARAMS: JSON.stringify(params)
            }
        }
    );
    if (result.status !== 0) throw new Error(`query failed: ${result.stderr || result.stdout}`);
    const line = result.stdout.split("\n").find((l) => l.startsWith("ROWS:"));
    return JSON.parse(line!.slice(5));
}

/**
 * Creating a PGlite database from nothing takes several seconds (initdb), and every test that starts a server in its
 * own process would pay that. Instead one finished, migrated database is built once per migration set and copied.
 * An existing folder is left alone, so a second start on the same database sees what the first one wrote.
 */
export function pgFromTemplate(folder: string): string {
    if (fs.existsSync(folder)) return folder;
    const migrations = path.join(ROOT, "src", "db", "migrations");
    const hash = crypto.createHash("sha1");
    for (const file of fs.readdirSync(migrations).sort()) hash.update(file).update(fs.readFileSync(path.join(migrations, file)));
    const template = path.join(os.tmpdir(), `rideshare-pg-template-${hash.digest("hex").slice(0, 12)}`);
    if (!fs.existsSync(path.join(template, "PG_VERSION"))) {
        const building = `${template}-${process.pid}`;
        queryFolder(building, "SELECT 1");
        try {
            fs.renameSync(building, template);
        } catch {
            fs.rmSync(building, { recursive: true, force: true }); // another test run got there first
        }
    }
    fs.mkdirSync(path.dirname(folder), { recursive: true });
    fs.cpSync(template, folder, { recursive: true });
    return folder;
}
