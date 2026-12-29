/**
 * Runs the service and API tests on the Postgres named by DATABASE_URL (backend/.env), inside a throwaway `test_*`
 * schema, to prove the app behaves the same on a real server as on the in-process PGlite the normal tests use.
 * Real concurrency happens here: PGlite has one connection, a server has a pool. Cleans up its schema afterwards, and any left behind by a run that was killed.
 */
import { spawnSync } from "node:child_process";
import dotenv from "dotenv";
import path from "node:path";

const root = path.join(import.meta.dirname, "..");
dotenv.config({ path: path.join(root, ".env"), quiet: true });
const url = (process.env.DATABASE_URL || "").trim();
if (!url) {
    console.error("Set DATABASE_URL in backend/.env first (see .env.example).");
    process.exit(1);
}

// Name test files to run just those: npm run test:postgres -- tests/api/e2e.test.ts
const files = process.argv.slice(2);
const env = { ...process.env, TEST_DATABASE_URL: url, DATABASE_URL: url };
// A run that was killed leaves its schema behind; clear any such leftovers first, as well as cleaning up after this run.
spawnSync(process.execPath, ["scripts/drop-test-schemas.ts"], { cwd: root, env, stdio: "inherit" });
const tests = spawnSync(
    process.execPath,
    [
        "--test",
        "--test-concurrency=1",
        ...(files.length ? files : ["tests/services/*.test.ts", "tests/api/*.test.ts", "tests/unit/domain.test.ts"])
    ],
    { cwd: root, env, stdio: "inherit" }
);
const clean = spawnSync(process.execPath, ["scripts/drop-test-schemas.ts"], { cwd: root, env, stdio: "inherit" });
process.exitCode = tests.status || clean.status || 0;
