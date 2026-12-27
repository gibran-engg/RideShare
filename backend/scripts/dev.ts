/**
 * Starts every service in one terminal:
 *   API (3000), Admin app (3002) and, in development, the dev OAuth provider (4000), all in one process
 * (src/dev/all.ts) because the local database, PGlite, belongs to one process at a time.
 * The web app is started separately: cd ../frontend && npm run dev
 */
import path from "node:path";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import config from "../src/config.ts";

const root = path.join(import.meta.dirname, "..");

interface Service {
    name: string;
    color: number;
    script: string;
}

const services: Service[] = [{ name: "dev", color: 36, script: "src/dev/all.ts" }];

const children: ChildProcess[] = [];
let shuttingDown = false;

function prefix(service: Service, chunk: Buffer): string {
    const label = `\x1b[${service.color}m[${service.name.padEnd(5)}]\x1b[0m `;
    return (
        chunk
            .toString()
            .split(/\r?\n/)
            .filter((line) => line.length)
            .map((line) => label + line)
            .join("\n") + "\n"
    );
}

for (const service of services) {
    const child = spawn(
        process.execPath,
        ["--disable-warning=ExperimentalWarning", "--import", "./scripts/child-guard.ts", service.script],
        {
            cwd: root,
            env: process.env,
            stdio: ["ignore", "pipe", "pipe", "ipc"]
        }
    );
    child.stdout!.on("data", (chunk) => process.stdout.write(prefix(service, chunk)));
    child.stderr!.on("data", (chunk) => process.stderr.write(prefix(service, chunk)));
    child.on("exit", (code) => {
        if (!shuttingDown) {
            console.error(`[${service.name}] exited with code ${code}. Stopping everything.`);
            shutdown(code || 1);
        }
    });
    children.push(child);
}

function shutdown(code = 0): void {
    if (shuttingDown) return;
    shuttingDown = true;
    for (const child of children) if (child.exitCode === null) child.kill();
    setTimeout(() => process.exit(code), 300);
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

setTimeout(() => {
    console.log(`
  RideShare is starting:
    API               ${config.urls.api}   (docs: ${config.urls.api}/docs)
    Admin app         ${config.urls.admin}
    ${config.oauth.mock.enabled ? `Dev OAuth         ${config.urls.mockOAuth}` : ""}
  Sign-in: ${
      config.identity.provider === "supabase"
          ? `Supabase (${config.identity.issuer})`
          : config.identity.provider === "auth0"
            ? `Auth0 (${config.identity.issuer})`
            : "Dev sign-in (set AUTH_PROVIDER=supabase and SUPABASE_* in .env, or AUTH0_*)"
  }
  Web app: cd ../frontend && npm run dev, then open ${config.urls.web}
`);
}, 800);
