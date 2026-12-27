import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import pg from "pg";
import config from "../config.ts";

/**
 * The database: Postgres, reached through one small async API.
 *
 *   one / all / run / insert   take SQL with `?` placeholders (turned into $1, $2... here) and the values after it
 *   transaction(fn)            runs fn atomically; calls inside it (however deep, however async) join it automatically
 *
 * Two engines sit behind it with the same behaviour: a real Postgres server (DATABASE_URL: Supabase, Render...) or
 * PGlite, Postgres running inside this process, for local development, the tests and the demo.
 */

export type Row = Record<string, unknown>;

interface Queryable {
    query(sql: string, params: unknown[]): Promise<{ rows: Row[]; changes: number }>;
    exec(sql: string): Promise<void>;
}

interface Engine extends Queryable {
    name: "postgres" | "pglite";
    transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
    close(): Promise<void>;
}

const MIGRATIONS_DIR = path.join(import.meta.dirname, "migrations");
/** Any number: migrations from several processes at once (API and admin) queue behind this lock. */
const MIGRATION_LOCK = 727_274;

/** Migration files, in order: NNN_name.sql. Their number is the schema version they produce. */
export function migrationFiles(): { version: number; name: string; file: string }[] {
    return fs
        .readdirSync(MIGRATIONS_DIR)
        .filter((name) => /^\d{3}_[a-z0-9_]+\.sql$/.test(name))
        .sort()
        .map((name) => ({ version: Number.parseInt(name.slice(0, 3), 10), name, file: path.join(MIGRATIONS_DIR, name) }));
}

/** `?` placeholders to $1, $2... (ignoring any inside quoted text). */
export function toPostgres(sql: string): string {
    let n = 0;
    let quote = false;
    let out = "";
    for (const ch of sql) {
        if (ch === "'") quote = !quote;
        out += ch === "?" && !quote ? `$${++n}` : ch;
    }
    return out;
}

/** Values as the driver wants them: no booleans (flags are 0/1 columns) and no undefined. */
function values(params: unknown[]): unknown[] {
    return params.map((value) => (typeof value === "boolean" ? Number(value) : value === undefined ? null : value));
}

function postgresEngine(url: string): Engine {
    // Counts and sums come back as numbers, not strings. Every id and timestamp here fits well within 2^53.
    pg.types.setTypeParser(20, (value) => Number(value));
    pg.types.setTypeParser(1700, (value) => Number(value));
    const local = /@(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(url);
    const schema = config.database.schema;
    // With a schema set (tests), each new connection finishes `SET search_path` before the pool hands it out. Doing it in a
    // pool "connect" listener instead left an unawaited query whose failure crashed the process.
    class SchemaClient extends pg.Client {
        // pg overloads connect() for promises and callbacks (the pool uses the callback form); this keeps both.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        override connect(callback?: any): any {
            if (!callback)
                return super
                    .connect()
                    .then(() => this.query(`SET search_path TO "${schema}", public`))
                    .then(() => undefined);
            super.connect((err?: Error) => {
                if (err) return callback(err);
                this.query(`SET search_path TO "${schema}", public`).then(
                    () => callback(),
                    (setErr: Error) => callback(setErr)
                );
            });
        }
    }
    const pool = new pg.Pool({
        connectionString: url,
        max: config.database.poolSize,
        ssl: local ? undefined : { rejectUnauthorized: config.database.sslVerify },
        ...(schema ? { Client: SchemaClient as unknown as typeof pg.Client } : {})
    });
    // An idle connection dropped by the server must not crash the process; the pool replaces it.
    pool.on("error", (err) => console.error("Database connection error:", err.message));

    const wrap = (client: pg.Pool | pg.PoolClient): Queryable => ({
        async query(sql, params) {
            const result = await client.query(sql, params as unknown[]);
            return { rows: result.rows as Row[], changes: result.rowCount ?? 0 };
        },
        async exec(sql) {
            await client.query(sql);
        }
    });
    return {
        name: "postgres",
        ...wrap(pool),
        async transaction(fn) {
            const client = await pool.connect();
            try {
                await client.query("BEGIN");
                const result = await fn(wrap(client));
                await client.query("COMMIT");
                return result;
            } catch (err) {
                await client.query("ROLLBACK").catch(() => {});
                throw err;
            } finally {
                client.release();
            }
        },
        close: () => pool.end()
    };
}

function pgliteEngine(dir: string): Engine {
    if (dir !== ":memory:") fs.mkdirSync(dir, { recursive: true });
    const lite = new PGlite(dir === ":memory:" ? undefined : dir);
    const wrap = (client: PGlite | { query: PGlite["query"]; exec: PGlite["exec"] }): Queryable => ({
        async query(sql, params) {
            const result = await client.query<Row>(sql, params);
            return { rows: result.rows, changes: result.affectedRows ?? 0 };
        },
        async exec(sql) {
            await client.exec(sql);
        }
    });
    return {
        name: "pglite",
        ...wrap(lite),
        // PGlite has one connection and queues everything else until a transaction ends.
        transaction: (fn) => lite.transaction((tx) => fn(wrap(tx))),
        close: () => lite.close()
    };
}

let engine: Promise<Engine> | undefined;
/**
 * The transaction the current async flow belongs to. Timers and listeners started inside a transaction inherit it and
 * may run after it ended, so it is marked finished and queries from such leftovers go to the pool instead.
 */
const scope = new AsyncLocalStorage<{ tx: Queryable; open: boolean }>();

function currentTransaction(): Queryable | undefined {
    const store = scope.getStore();
    return store?.open ? store.tx : undefined;
}

async function connect(): Promise<Engine> {
    const db = config.database.url ? postgresEngine(config.database.url) : pgliteEngine(config.database.path);
    if (db.name === "postgres" && config.database.schema) await db.exec(`CREATE SCHEMA IF NOT EXISTS "${config.database.schema}"`);
    await db.exec(
        "CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD HH24:MI:SS'))"
    );
    await migrate(db);
    return db;
}

/** The open database, opened (and migrated) on first use. */
function open(): Promise<Engine> {
    engine ??= connect().catch((err) => {
        engine = undefined;
        throw err;
    });
    return engine;
}

/** Applies pending migrations, each in its own transaction; processes starting together take turns. */
async function migrate(db: Engine): Promise<number[]> {
    const applied: number[] = [];
    for (const migration of migrationFiles()) {
        const done = await db
            .transaction(async (tx) => {
                if (db.name === "postgres") await tx.query("SELECT pg_advisory_xact_lock($1)", [MIGRATION_LOCK]);
                const existing = await tx.query("SELECT 1 FROM schema_migrations WHERE version = $1", [migration.version]);
                if (existing.rows.length) return false;
                await tx.exec(fs.readFileSync(migration.file, "utf8"));
                await tx.query("INSERT INTO schema_migrations (version, name) VALUES ($1, $2)", [migration.version, migration.name]);
                return true;
            })
            .catch((err: Error) => {
                throw new Error(`Migration ${migration.name} failed: ${err.message}`, { cause: err });
            });
        if (done) applied.push(migration.version);
    }
    return applied;
}

/** Connects and migrates now (otherwise the first query does), so a bad DATABASE_URL fails at start-up. */
export async function ready(): Promise<"postgres" | "pglite"> {
    return (await open()).name;
}

const listeners = new Set<(sql: string) => void>();

/** Calls `listener` with the SQL (with `?` placeholders) of every statement run through this module. For tests. Returns the stop function. */
export function observe(listener: (sql: string) => void): () => void {
    listeners.add(listener);
    return () => void listeners.delete(listener);
}

async function queryable(sql: string): Promise<Queryable> {
    for (const listener of listeners) listener(sql);
    return currentTransaction() ?? (await open());
}

/** The first row, or undefined. */
export async function one<T = Row>(sql: string, ...params: unknown[]): Promise<T | undefined> {
    const { rows } = await (await queryable(sql)).query(toPostgres(sql), values(params));
    return rows[0] as T | undefined;
}

export async function all<T = Row>(sql: string, ...params: unknown[]): Promise<T[]> {
    const { rows } = await (await queryable(sql)).query(toPostgres(sql), values(params));
    return rows as T[];
}

/** Runs a write; resolves how many rows it changed. */
export async function run(sql: string, ...params: unknown[]): Promise<number> {
    const { changes } = await (await queryable(sql)).query(toPostgres(sql), values(params));
    return changes;
}

/** Runs an INSERT into a table with an `id` column; resolves the new row's id. */
export async function insert(sql: string, ...params: unknown[]): Promise<number> {
    const { rows } = await (await queryable(sql)).query(`${toPostgres(sql)} RETURNING id`, values(params));
    return Number(rows[0]!.id);
}

/** Runs SQL with no values and more than one statement (migrations, test set-up). */
export async function exec(sql: string): Promise<void> {
    await (await queryable(sql)).exec(sql);
}

/** Run fn atomically; anything it throws rolls everything back. Nested calls join the outer transaction. */
export async function transaction<T>(fn: () => Promise<T>): Promise<T> {
    if (currentTransaction()) return fn();
    const db = await open();
    return db.transaction((tx) => {
        const store = { tx, open: true };
        return scope.run(store, fn).finally(() => {
            store.open = false;
        });
    });
}

export async function schemaVersion(): Promise<number> {
    const row = await one<{ version: number | null }>("SELECT MAX(version) AS version FROM schema_migrations");
    return Number(row?.version ?? 0);
}

/** Size of the database in bytes, for the dashboard. */
export async function databaseBytes(): Promise<number | null> {
    const row = await one<{ bytes: number }>("SELECT pg_database_size(current_database()) AS bytes");
    return row ? Number(row.bytes) : null;
}

export async function engineName(): Promise<"postgres" | "pglite"> {
    return (await open()).name;
}

/** True when the error is Postgres's "that value already exists" (a unique index refused it). */
export function isUniqueViolation(err: unknown): boolean {
    return (err as { code?: string } | null)?.code === "23505";
}

export async function close(): Promise<void> {
    if (!engine) return;
    const db = await engine.catch(() => undefined);
    engine = undefined;
    await db?.close();
}
