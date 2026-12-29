import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import dotenv from "dotenv";

// The backend folder (this file is in src/). .env, data/ and uploads are resolved from here.
const ROOT_DIR = path.resolve(import.meta.dirname, "..");

dotenv.config({ path: path.join(ROOT_DIR, ".env"), quiet: true });

const env = process.env;
const isProduction = env.NODE_ENV === "production";
// A public demo (fake data only): shows the dev sign-in with test accounts and seeds demo data at start-up.
const demoMode = env.DEMO_MODE === "true";

/** Path part of a URL without a trailing slash: "" for http://localhost:3002, "/admin" for https://host/admin. */
export function basePath(url: string): string {
    return new URL(url).pathname.replace(/\/+$/, "");
}

function port(name: string, fallback: number): number {
    return Number.parseInt(env[name] || "", 10) || fallback;
}

/** The PC's Wi-Fi/LAN address, so a phone on the same network can reach the dev servers. */
function lanAddress(): string {
    const candidates = Object.values(os.networkInterfaces())
        .flat()
        .filter((iface): iface is os.NetworkInterfaceInfo => Boolean(iface && iface.family === "IPv4" && !iface.internal))
        .map((iface) => iface.address);
    return (
        candidates.find((ip) => ip.startsWith("192.168.")) || candidates.find((ip) => ip.startsWith("10.")) || candidates[0] || "localhost"
    );
}

const ports = {
    api: port("API_PORT", port("PORT", 3000)),
    admin: port("ADMIN_APP_PORT", 3002),
    mockOAuth: port("MOCK_OAUTH_PORT", 4000),
    web: port("WEB_PORT", 5173)
};

// Host the phone uses to reach this machine in development.
const devHost = env.DEV_HOST || lanAddress();

function secret(name: string): string {
    const value = env[name];
    if (value) return value;
    if (isProduction) throw new Error(`${name} must be set in production.`);
    // Dev fallback: anything signed with it stops working after a restart.
    return crypto.randomBytes(32).toString("hex");
}

// Auth0 tenant, e.g. "dev-abc123.us.auth0.com" (with or without https://).
const auth0Domain = (env.AUTH0_DOMAIN || "").replace(/^https?:\/\//, "").replace(/\/+$/, "");
// Demo mode uses the test sign-in, even if Auth0 settings are lying around in .env, unless DEMO_REAL_LOGIN=true asks
// for the real thing: Auth0 sign-in and roles, with the demo's fake data and on-screen SMS codes. If that is
// asked for but the Auth0 settings are missing, the demo quietly falls back to the test sign-in instead of breaking.
const demoRealLogin = demoMode && env.DEMO_REAL_LOGIN === "true";
// Supabase Auth is an explicit choice (AUTH_PROVIDER=supabase), so adding its settings to .env never changes who signs
// people in by surprise. It wins over Auth0 when both are configured.
const supabaseUrl = (env.SUPABASE_URL || "").replace(/\/+$/, "");
const supabaseKey = env.SUPABASE_PUBLISHABLE_KEY || "";
const supabaseEnabled = env.AUTH_PROVIDER === "supabase";
if (supabaseEnabled && !(supabaseUrl && supabaseKey)) {
    throw new Error("SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY must be set when AUTH_PROVIDER=supabase.");
}
// Where driver documents are kept. "disk" (the default) is a folder, "supabase" a private Storage bucket that outlives
// restarts. Like the sign-in choice it is explicit, so a key lying around in .env never moves files by surprise.
const documentStorage = env.DOCUMENT_STORAGE === "supabase" ? "supabase" : "disk";
const supabaseSecretKey = env.SUPABASE_SECRET_KEY || "";
if (documentStorage === "supabase" && !(supabaseUrl && supabaseSecretKey)) {
    throw new Error("SUPABASE_URL and SUPABASE_SECRET_KEY must be set when DOCUMENT_STORAGE=supabase.");
}
if (isProduction && !demoMode && documentStorage === "disk") {
    console.warn(
        "Documents are kept in a folder (DOCUMENT_STORAGE=disk). On a host whose disk is wiped on deploy, uploaded licences and IDs will be lost: set DOCUMENT_STORAGE=supabase."
    );
}
const auth0Enabled =
    !supabaseEnabled && (!demoMode || demoRealLogin) && Boolean(auth0Domain && env.AUTH0_AUDIENCE && env.AUTH0_APP_CLIENT_ID);
if (isProduction && !demoMode && !auth0Enabled && !supabaseEnabled) {
    throw new Error(
        "Sign-in is not configured: set AUTH_PROVIDER=supabase with SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY, or AUTH0_DOMAIN, AUTH0_AUDIENCE and AUTH0_APP_CLIENT_ID " +
            "(or DEMO_MODE=true for a fake-data demo)."
    );
}

// The dev provider stands in for Auth0 only while Auth0 isn't configured, so the API trusts exactly one issuer.
// In production it is only allowed in demo mode.
const mockOAuthEnabled = (!isProduction || demoMode) && !auth0Enabled && !supabaseEnabled && env.MOCK_OAUTH_ENABLED !== "false";

// One public address (PUBLIC_URL, or the one Render provides) puts everything behind a single host:
// the web app and API at the root, the admin site at /admin and the dev sign-in at /oauth.
// Without it, development uses one port per service.
const publicUrl = (env.PUBLIC_URL || env.RENDER_EXTERNAL_URL || "").replace(/\/+$/, "");
const apiUrl = env.API_URL || publicUrl || `http://${devHost}:${ports.api}`;
const webUrl = (env.WEB_URL || publicUrl || `http://localhost:${ports.web}`).replace(/\/$/, "");
const mockOAuthUrl = env.MOCK_OAUTH_URL || (publicUrl ? `${publicUrl}/oauth` : `http://${devHost}:${ports.mockOAuth}`);
const adminUrl = (env.ADMIN_APP_URL || (publicUrl ? `${publicUrl}/admin` : `http://localhost:${ports.admin}`)).replace(/\/$/, "");
const auth0Issuer = `https://${auth0Domain}/`;
const supabaseIssuer = `${supabaseUrl}/auth/v1`;

const maptilerKey = env.MAPTILER_KEY || "";
const mapStyle = env.MAPTILER_STYLE || "dataviz-dark";

/** OAuth clients: the web app (public, PKCE) and the admin website (confidential). */
export type AppKey = "app" | "admin";

const config = {
    isProduction,
    demoMode,
    /**
     * Whether onboarding texts a code to the phone. With Supabase the email address is already confirmed by a code at
     * sign-up, so the phone number is collected but not verified (REQUIRE_PHONE_VERIFICATION=true brings the step back,
     * once a real SMS provider exists). Auth0 and the dev sign-in keep the SMS step as before.
     */
    phoneVerification: env.REQUIRE_PHONE_VERIFICATION ? env.REQUIRE_PHONE_VERIFICATION === "true" : !supabaseEnabled,
    /**
     * Demo with real Auth0 sign-in (DEMO_REAL_LOGIN). The seeded rider and driver can be given the emails of
     * accounts in the Auth0 tenant, so signing in there lands in a ready account (a verified email links them).
     * `hint` is free text for the welcome page, e.g. the demo logins; it lives in the host's settings, not in git.
     */
    demo: {
        realLogin: demoMode && (supabaseEnabled || (auth0Enabled && demoRealLogin)),
        riderEmail: (env.DEMO_RIDER_EMAIL || "rider@example.test").trim().toLowerCase(),
        driverEmail: (env.DEMO_DRIVER_EMAIL || "driver@example.test").trim().toLowerCase(),
        hint: (env.DEMO_ACCOUNT_HINT || "").trim().slice(0, 400) || null
    },
    /** True when one server hosts everything behind a single public address. */
    singleHost: Boolean(publicUrl),
    ports,
    devHost,
    urls: {
        // Public URL of the API.
        api: apiUrl,
        // The web app (Vite in development). It signs in with Auth0 (or the dev provider) straight from the browser.
        web: webUrl,
        admin: adminUrl,
        mockOAuth: mockOAuthUrl
    },
    /** How long a ride request waits for a driver, how recent a driver's last position must be to count as online, and how often both are checked. */
    dispatch: {
        requestTtlSeconds: Number(env.REQUEST_TTL_SECONDS) || 300,
        driverFreshSeconds: Number(env.DRIVER_FRESH_SECONDS) || 120,
        sweepSeconds: Number(env.SWEEP_SECONDS) || 15
    },
    /** Requests per minute one IP may make to the API (tests raise it). */
    rateLimitPerMinute: Number(env.RATE_LIMIT_PER_MINUTE) || 600,
    /**
     * The database. With DATABASE_URL set (Supabase's Session pooler address, or any Postgres) the app talks to that
     * server. Without it, it runs PGlite, a real Postgres inside this process, keeping its files in DATABASE_PATH (a
     * folder; ":memory:" keeps nothing). That is what local development, the tests and the demo use: no server to install.
     */
    database: {
        url: (env.DATABASE_URL || "").trim(),
        path: env.DATABASE_PATH === ":memory:" ? ":memory:" : path.resolve(ROOT_DIR, env.DATABASE_PATH || "data/pglite"),
        poolSize: Number(env.DATABASE_POOL_SIZE) || 10,
        /** Optional: keep every table in this schema instead of `public` (for trying the app on a shared database without touching it). */
        schema: /^[a-z_][a-z0-9_]{0,40}$/.test(env.DATABASE_SCHEMA || "") ? (env.DATABASE_SCHEMA as string) : "",
        /**
         * Remote servers are reached over TLS and their certificate is checked, unless DATABASE_SSL_VERIFY=false.
         * Supabase's own root certificate ships in certs/; DATABASE_SSL_CA adds another authority's PEM file.
         */
        sslVerify: env.DATABASE_SSL_VERIFY !== "false",
        sslCaFiles: [
            path.resolve(ROOT_DIR, "certs/supabase-root-2021-ca.crt"),
            ...(env.DATABASE_SSL_CA ? [path.resolve(ROOT_DIR, env.DATABASE_SSL_CA)] : [])
        ]
    },
    uploadDir: path.resolve(ROOT_DIR, env.UPLOAD_DIR || "data/uploads"),
    documents: {
        provider: documentStorage as "disk" | "supabase",
        supabase: { url: supabaseUrl, secretKey: supabaseSecretKey, bucket: env.SUPABASE_STORAGE_BUCKET || "driver-documents" },
        /** Photos are shrunk before they are stored: the longest side in pixels and the WebP quality (lower is smaller). */
        images: {
            maxEdge: Math.min(4000, Math.max(300, Number(env.DOCUMENT_IMAGE_MAX_EDGE) || 1400)),
            quality: Math.min(100, Math.max(1, Number(env.DOCUMENT_IMAGE_QUALITY) || 45))
        }
    },
    /** The built web app (frontend/dist), served by the single-host server. */
    webDist: path.resolve(ROOT_DIR, env.WEB_DIST || "../frontend/dist"),
    sessionSecret: secret("SESSION_SECRET"),
    /**
     * Who signs users in and issues the JWT access tokens the API accepts: Auth0, or the dev
     * provider in mock-oauth/ when Auth0 isn't configured (never in production).
     */
    identity: {
        provider: (supabaseEnabled ? "supabase" : auth0Enabled ? "auth0" : "mock") as "supabase" | "auth0" | "mock",
        issuer: supabaseEnabled ? supabaseIssuer : auth0Enabled ? auth0Issuer : mockOAuthUrl,
        jwksUri: supabaseEnabled
            ? `${supabaseIssuer}/.well-known/jwks.json`
            : auth0Enabled
              ? `${auth0Issuer}.well-known/jwks.json`
              : `${mockOAuthUrl}/jwks`,
        userinfoUrl: supabaseEnabled ? `${supabaseIssuer}/user` : auth0Enabled ? `${auth0Issuer}userinfo` : `${mockOAuthUrl}/userinfo`,
        // What access tokens must be issued for (the JWT "aud" claim): Supabase always uses "authenticated"; Auth0 has our API identifier.
        audience: supabaseEnabled ? "authenticated" : env.AUTH0_AUDIENCE || "https://api.rideshare.local",
        // What the web app signs in with: for Supabase this is the publishable key (public by design).
        appClientId: supabaseEnabled ? supabaseKey : auth0Enabled ? env.AUTH0_APP_CLIENT_ID! : "rideshare-app",
        // Where the roles (admin, rider, driver) are in the token. Auth0: a custom claim an Action fills.
        // Supabase: "app_metadata.roles", which only the dashboard or a server can set, never the user.
        rolesClaim: supabaseEnabled ? "app_metadata.roles" : env.AUTH0_ROLES_CLAIM || "https://rideshare.app/roles"
    },
    oauth: {
        auth0: {
            // Admin sign-in; needs the admin application's credentials on top of the tenant settings.
            enabled: Boolean(auth0Enabled && env.AUTH0_ADMIN_CLIENT_ID && env.AUTH0_ADMIN_CLIENT_SECRET),
            issuer: auth0Issuer,
            // The Regular Web Application the admin website signs in with.
            adminClientId: env.AUTH0_ADMIN_CLIENT_ID || "",
            adminClientSecret: env.AUTH0_ADMIN_CLIENT_SECRET || ""
        },
        mock: {
            enabled: mockOAuthEnabled,
            // Registered like the two Auth0 applications: a public app client and a confidential admin client.
            clients: {
                app: { clientId: "rideshare-app", clientSecret: null },
                admin: { clientId: "rideshare-admin-app", clientSecret: "dev-admin-app-secret" }
            } satisfies Record<AppKey, { clientId: string; clientSecret: string | null }>
        }
    },
    map: {
        // MapTiler (free key at cloud.maptiler.com). Without a key the apps fall back to CARTO,
        // which now shows an "API key required" watermark.
        configured: Boolean(maptilerKey),
        styleUrl: maptilerKey ? `https://api.maptiler.com/maps/${mapStyle}/style.json?key=${maptilerKey}` : null,
        tileUrl: maptilerKey
            ? `https://api.maptiler.com/maps/${mapStyle}/256/{z}/{x}/{y}@2x.png?key=${maptilerKey}`
            : "https://a.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}@2x.png",
        attribution: maptilerKey ? "© MapTiler © OpenStreetMap contributors" : "© OpenStreetMap contributors © CARTO"
    },
    payments: {
        provider: env.PAYMENT_PROVIDER || "mock",
        // Card and UPI need a real provider. The test-mode checkout lets the payer approve their own payment,
        // so outside development and the fake-data demo only cash is accepted until one is wired in.
        onlineEnabled: !isProduction || demoMode || (env.PAYMENT_PROVIDER || "mock") !== "mock",
        // Signs the payment gateway's callbacks (webhook-style), so a forged "paid" is rejected.
        webhookSecret: secret("PAYMENT_WEBHOOK_SECRET"),
        currency: "INR"
    },
    geo: {
        // Ola Maps is tried first for search, addresses, routes and map tiles (better Indian
        // addresses and traffic-aware ETAs); OpenStreetMap below is the fallback.
        olaKey: env.OLA_MAPS_API_KEY || "",
        olaUrl: env.OLA_MAPS_URL || "https://api.olamaps.io",
        // OpenStreetMap services. The public demo servers are fine for development;
        // self-host or use a commercial provider for production traffic.
        nominatimUrl: env.NOMINATIM_URL || "https://nominatim.openstreetmap.org",
        osrmUrl: env.OSRM_URL || "https://router.project-osrm.org",
        userAgent: env.GEO_USER_AGENT || "RideShare-dev/1.0 (student project)",
        // Bias place search toward the service area (Mumbai by default).
        viewbox: env.GEO_VIEWBOX || "72.75,19.30,73.10,18.88",
        countryCodes: env.GEO_COUNTRY_CODES || "in",
        // OSRM assumes empty roads; multiply its durations for city traffic.
        trafficFactor: Number(env.GEO_TRAFFIC_FACTOR) || 1.8
    },
    sms: { provider: env.SMS_PROVIDER || "console" }
};

export type Config = typeof config;
export default config;
