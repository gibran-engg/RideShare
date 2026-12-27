import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import type { AddressInfo } from "node:net";
import test from "node:test";
import assert from "node:assert/strict";
import { pgFromTemplate } from "../helpers/pg.ts";
import { SignJWT, exportJWK, generateKeyPair } from "jose";

/**
 * Sign-in through Supabase Auth, checked end to end: a real server process (AUTH_PROVIDER=supabase, production mode)
 * trusts tokens from a stub Supabase that serves ES256 public keys and answers "who is this token". Real Supabase
 * can't be used in a test, but everything our side decides is exercised: which tokens are accepted, where roles come
 * from, and that a user cannot give themselves a role.
 */

const PUBLISHABLE_KEY = "sb_publishable_test_key";
const children: ChildProcess[] = [];
let dir = "";
let stub: http.Server;
let stubUrl = "";
let origin = "";
const people = new Map<string, { id: string; email: string; confirmed: boolean; name?: string }>();
/** Email + password accounts the stub knows, for the admin console's password sign-in. */
const accounts = new Map<string, { password: string; roles: string[]; name: string }>([
    ["boss@example.org", { password: "correct horse battery", roles: ["admin"], name: "Bea Boss" }],
    ["rider@example.org", { password: "another good password", roles: [], name: "Rita Rider" }]
]);
const keyPair = await generateKeyPair("ES256");
const stranger = await generateKeyPair("ES256");

test.before(async () => {
    const publicJwk = { ...(await exportJWK(keyPair.publicKey)), kid: "test-key", alg: "ES256", use: "sig" };
    stub = http.createServer((req, res) => {
        res.setHeader("content-type", "application/json");
        if (req.url === "/auth/v1/.well-known/jwks.json") return void res.end(JSON.stringify({ keys: [publicJwk] }));
        if (req.url === "/auth/v1/user") {
            const token = (req.headers.authorization || "").replace("Bearer ", "");
            const person = people.get(token);
            if (req.headers.apikey !== PUBLISHABLE_KEY || !person) return void res.writeHead(401).end("{}");
            return void res.end(
                JSON.stringify({
                    id: person.id,
                    email: person.email,
                    email_confirmed_at: person.confirmed ? "2026-12-25T10:00:00Z" : null,
                    user_metadata: { full_name: person.name }
                })
            );
        }
        if (req.method === "POST" && req.url?.startsWith("/auth/v1/token?grant_type=password")) {
            let raw = "";
            req.on("data", (chunk) => (raw += chunk));
            req.on("end", () => {
                void (async () => {
                    const { email, password } = JSON.parse(raw) as { email: string; password: string };
                    const account = accounts.get(email);
                    if (req.headers.apikey !== PUBLISHABLE_KEY || !account || account.password !== password) {
                        return void res
                            .writeHead(400)
                            .end(JSON.stringify({ error: "invalid_grant", error_description: "Invalid login credentials" }));
                    }
                    const jwt = await token({ email, appRoles: account.roles, name: account.name });
                    const person = people.get(jwt)!;
                    res.end(
                        JSON.stringify({
                            access_token: jwt,
                            user: {
                                id: person.id,
                                email,
                                email_confirmed_at: "2026-12-25T10:00:00Z",
                                user_metadata: { full_name: account.name }
                            }
                        })
                    );
                })();
            });
            return;
        }
        res.writeHead(404).end("{}");
    });
    await new Promise<void>((resolve) => stub.listen(0, "127.0.0.1", resolve));
    stubUrl = `http://127.0.0.1:${(stub.address() as AddressInfo).port}`;

    dir = fs.mkdtempSync(path.join(os.tmpdir(), "rideshare-supabase-"));
    fs.mkdirSync(path.join(dir, "dist"), { recursive: true });
    fs.writeFileSync(path.join(dir, "dist", "index.html"), '<!doctype html><div id="root"></div>');
    const port = 4730;
    origin = `http://127.0.0.1:${port}`;
    let output = "";
    const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "src/server.ts"], {
        cwd: path.join(import.meta.dirname, "..", ".."),
        env: {
            ...process.env,
            NODE_ENV: "production",
            DEMO_MODE: "",
            PUBLIC_URL: origin,
            PORT: String(port),
            SESSION_SECRET: "test-secret",
            PAYMENT_WEBHOOK_SECRET: "test-webhook-secret",
            DATABASE_URL: "",
            DATABASE_PATH: pgFromTemplate(path.join(dir, "pg")),
            UPLOAD_DIR: path.join(dir, "uploads"),
            WEB_DIST: path.join(dir, "dist"),
            AUTH_PROVIDER: "supabase",
            SUPABASE_URL: stubUrl,
            SUPABASE_PUBLISHABLE_KEY: PUBLISHABLE_KEY,
            DOCUMENT_STORAGE: "",
            SUPABASE_SECRET_KEY: "",
            // Everything else about sign-in must come from Supabase, whatever is in the developer's own .env.
            AUTH0_DOMAIN: "",
            AUTH0_AUDIENCE: "",
            AUTH0_APP_CLIENT_ID: "",
            AUTH0_ADMIN_CLIENT_ID: "",
            AUTH0_ADMIN_CLIENT_SECRET: "",
            DEMO_REAL_LOGIN: "",
            API_PORT: "",
            ADMIN_APP_URL: "",
            MOCK_OAUTH_URL: "",
            API_URL: "",
            WEB_URL: ""
        },
        stdio: ["ignore", "pipe", "pipe"]
    });
    children.push(child);
    child.stdout!.on("data", (chunk) => (output += chunk));
    child.stderr!.on("data", (chunk) => (output += chunk));
    for (let attempt = 0; attempt < 600; attempt++) {
        if (child.exitCode !== null) throw new Error(`Server exited early:\n${output}`);
        try {
            if ((await fetch(`${origin}/api/v1/health`)).ok) return;
        } catch {
            // Not listening yet.
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`Server did not start:\n${output}`);
});

test.after(async () => {
    for (const child of children) {
        if (child.exitCode === null && child.signalCode === null) {
            const exited = new Promise((resolve) => child.once("exit", resolve));
            child.kill();
            await exited;
        }
    }
    await new Promise((resolve) => stub?.close(resolve));
    if (dir) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

interface TokenOptions {
    email?: string;
    confirmed?: boolean;
    name?: string;
    appRoles?: string[];
    userRoles?: string[];
    audience?: string;
    issuer?: string;
    expiresIn?: string;
    key?: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"];
}

let counter = 0;
/** A token like Supabase issues, and the stub's record of who it belongs to. */
async function token(options: TokenOptions = {}): Promise<string> {
    const id = `00000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`;
    const email = options.email ?? `person${counter}@example.org`;
    const jwt = await new SignJWT({
        email,
        role: "authenticated",
        app_metadata: options.appRoles ? { provider: "email", roles: options.appRoles } : { provider: "email" },
        user_metadata: options.userRoles ? { roles: options.userRoles } : {}
    })
        .setProtectedHeader({ alg: "ES256", kid: "test-key" })
        .setSubject(id)
        .setIssuer(options.issuer ?? `${stubUrl}/auth/v1`)
        .setAudience(options.audience ?? "authenticated")
        .setIssuedAt()
        .setExpirationTime(options.expiresIn ?? "1h")
        .sign(options.key ?? keyPair.privateKey);
    people.set(jwt, { id, email, confirmed: options.confirmed ?? true, name: options.name });
    return jwt;
}

const me = (jwt: string) => fetch(`${origin}/api/v1/me`, { headers: { authorization: `Bearer ${jwt}` } });

test("the app is told to sign in through Supabase, and the test sign-in is not there", async () => {
    const config = (await (await fetch(`${origin}/api/v1/config`)).json()) as { auth: Record<string, string>; demoMode: boolean };
    assert.equal(config.auth.provider, "supabase");
    assert.equal(config.auth.issuer, `${stubUrl}/auth/v1`);
    assert.equal(config.auth.clientId, PUBLISHABLE_KEY);
    assert.equal(config.demoMode, false);
    const jwks = await fetch(`${origin}/oauth/jwks`);
    assert.doesNotMatch(jwks.headers.get("content-type") ?? "", /json/);
});

test("a valid Supabase token creates the account from the verified profile and starts onboarding", async () => {
    const jwt = await token({ email: "Asha@Example.org", name: "Asha Rao" });
    const res = await me(jwt);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { user: { email: string; name: string }; next: string; auth: { provider: string; roles: string[] } };
    assert.equal(body.user.email, "asha@example.org");
    assert.equal(body.user.name, "Asha Rao");
    assert.equal(body.next, "profile", "a new account is sent to onboarding");
    assert.equal(body.auth.provider, "supabase");
    assert.deepEqual(body.auth.roles, []);
});

test("roles come from app_metadata, and a user cannot give themselves one through user_metadata", async () => {
    const admin = (await (await me(await token({ appRoles: ["admin"] }))).json()) as { isAdmin: boolean; auth: { roles: string[] } };
    assert.equal(admin.isAdmin, true);
    assert.deepEqual(admin.auth.roles, ["admin"]);

    // user_metadata is writable by the user themselves in Supabase, so it must never grant anything.
    const sneaky = (await (await me(await token({ userRoles: ["admin"] }))).json()) as { isAdmin: boolean; auth: { roles: string[] } };
    assert.equal(sneaky.isAdmin, false);
    assert.deepEqual(sneaky.auth.roles, []);
});

test("forged, expired and misdirected tokens are refused", async () => {
    const wrongAudience = await token({ audience: "someone-else" });
    const wrongIssuer = await token({ issuer: "https://evil.example/auth/v1" });
    const expired = await token({ expiresIn: "-5m" });
    const wrongKey = await token({ key: stranger.privateKey });
    const unsigned = `${Buffer.from('{"alg":"none"}').toString("base64url")}.${Buffer.from(JSON.stringify({ sub: "x", aud: "authenticated", iss: `${stubUrl}/auth/v1`, exp: 9999999999 })).toString("base64url")}.`;
    const shared = await new SignJWT({ app_metadata: { roles: ["admin"] } })
        .setProtectedHeader({ alg: "HS256" })
        .setSubject("x")
        .setIssuer(`${stubUrl}/auth/v1`)
        .setAudience("authenticated")
        .setExpirationTime("1h")
        .sign(new TextEncoder().encode("guessed-secret"));
    for (const [name, jwt] of Object.entries({ wrongAudience, wrongIssuer, expired, wrongKey, unsigned, shared })) {
        assert.equal((await me(jwt)).status, 401, name);
    }
    assert.equal((await fetch(`${origin}/api/v1/me`)).status, 401, "no token at all");
});

test("an account is only linked by a confirmed email", async () => {
    // Someone signs up in Supabase with another person's address but never confirms it: they get no way to impersonate.
    const first = await token({ email: "owner@example.org", name: "Owner" });
    assert.equal((await me(first)).status, 200);
    const impostor = await token({ email: "owner@example.org", confirmed: false });
    const res = await me(impostor);
    assert.equal(res.status, 403, "an unconfirmed address must not take over the existing account");
    const body = (await res.json()) as { error: { code: string; message: string } };
    assert.equal(body.error.code, "FORBIDDEN");
    assert.match(body.error.message, /Verify your email/);
});

test("sign-up onboarding skips the SMS step: the email was already confirmed at sign-up", async () => {
    const post = (jwt: string, route: string, body: unknown) =>
        fetch(`${origin}/api/v1${route}`, {
            method: "POST",
            headers: { authorization: `Bearer ${jwt}`, "content-type": "application/json" },
            body: JSON.stringify(body)
        });

    const rider = await token({ name: "Rita Rider" });
    const riderSaved = await post(rider, "/onboarding/profile", { role: "rider", name: "Rita Rider", phone: "9811122233" });
    assert.equal(riderSaved.status, 200);
    const riderState = (await riderSaved.json()) as { next: string; devSms?: unknown };
    assert.equal(riderState.next, "ready", "a rider goes straight to the map");
    assert.equal(riderState.devSms, undefined);

    const driver = await token({ name: "Dev Driver" });
    const driverState = (await (
        await post(driver, "/onboarding/profile", { role: "driver", name: "Dev Driver", phone: "9811122244" })
    ).json()) as {
        next: string;
    };
    assert.equal(driverState.next, "driver", "a driver goes on to licence and vehicle details");
});

/** Minimal cookie jar for a browser-like conversation with the admin site. */
async function adminVisit(jar: Map<string, string>, route: string, form?: Record<string, string>) {
    const res = await fetch(`${origin}/admin${route}`, {
        method: form ? "POST" : "GET",
        redirect: "manual",
        headers: {
            cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "),
            ...(form ? { "content-type": "application/x-www-form-urlencoded" } : {})
        },
        body: form ? new URLSearchParams(form) : undefined
    });
    for (const line of res.headers.getSetCookie()) {
        const [pair] = line.split(";");
        const [k, ...v] = pair!.split("=");
        jar.set(k!, v.join("="));
    }
    const text = await res.text();
    return { status: res.status, location: res.headers.get("location") ?? "", text };
}

const csrfIn = (html: string) => /name="_csrf" value="([^"]+)"/.exec(html)?.[1] ?? "";

test("the admin console signs in with email and password, and only for the admin role", async () => {
    const jar = new Map<string, string>();
    const page = await adminVisit(jar, "/login");
    assert.equal(page.status, 200);
    assert.match(page.text, /type="password"/);
    assert.doesNotMatch(page.text, /Dev sign-in|Continue with Auth0/);

    // Wrong password: back to the form with a message, no session.
    const wrong = await adminVisit(jar, "/login", { _csrf: csrfIn(page.text), email: "boss@example.org", password: "nope" });
    assert.equal(wrong.status, 302);
    const again = await adminVisit(jar, "/login");
    assert.match(again.text, /That email and password don(&#39;|')t match/);

    // A valid account without the admin role is refused, with the reason.
    const rider = await adminVisit(jar, "/login", {
        _csrf: csrfIn(again.text),
        email: "rider@example.org",
        password: "another good password"
    });
    assert.equal(rider.status, 302);
    const refused = await adminVisit(jar, "/login");
    assert.match(refused.text, /doesn(&#39;|')t have the admin role/);
    assert.equal((await adminVisit(jar, "/")).status, 302, "still signed out");

    // The admin gets in, and the console shows the role it let them in with.
    const ok = await adminVisit(jar, "/login", {
        _csrf: csrfIn(refused.text),
        email: "boss@example.org",
        password: "correct horse battery"
    });
    assert.equal(ok.status, 302);
    const overview = await adminVisit(jar, "/");
    assert.equal(overview.status, 200);
    assert.match(overview.text, /class="badge badge-info">admin</);
    assert.match(overview.text, /via Supabase|via supabase/i);

    // The form is protected against cross-site posts.
    const forged = await adminVisit(new Map(), "/login", { _csrf: "x", email: "boss@example.org", password: "correct horse battery" });
    assert.equal(forged.status, 403);
});
