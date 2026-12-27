import os from "node:os";
import path from "node:path";
import { defineConfig } from "@playwright/test";

const PORT = 3600;
const URL = `http://localhost:${PORT}`;

/**
 * Runs the real thing: the built web app, API, admin site and dev sign-in as ONE server (the way it is
 * deployed), on a fresh demo database. Build the web app first: `cd frontend && npm run build`.
 */
export default defineConfig({
  testDir: "./tests",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  // One server and one database, and the tests share its seeded accounts, so run them one at a time.
  workers: 1,
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: URL,
    // Locally use the Chrome that is already installed; in CI Playwright installs its own Chromium.
    channel: process.env.CI ? undefined : "chrome",
    viewport: { width: 430, height: 900 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "node --disable-warning=ExperimentalWarning src/server.ts",
    cwd: "../backend",
    url: `${URL}/api/v1/health`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      PORT: String(PORT),
      PUBLIC_URL: URL,
      NODE_ENV: "production",
      DEMO_MODE: "true",
      // The demo picker is what these tests drive, whatever sign-in the developer keeps in backend/.env.
      AUTH_PROVIDER: "",
      SUPABASE_URL: "",
      SUPABASE_PUBLISHABLE_KEY: "",
      DOCUMENT_STORAGE: "",
      SUPABASE_SECRET_KEY: "",
      DEMO_REAL_LOGIN: "",
      SESSION_SECRET: "e2e-session-secret",
      PAYMENT_WEBHOOK_SECRET: "e2e-webhook-secret",
      DATABASE_URL: "",
      DATABASE_PATH: path.join(
        os.tmpdir(),
        `rideshare-e2e-${Date.now()}`,
        "pglite",
      ),
      UPLOAD_DIR: path.join(
        os.tmpdir(),
        `rideshare-e2e-${Date.now()}`,
        "uploads",
      ),
      // Never call real map services: routes fall back to a straight-line estimate.
      OLA_MAPS_API_KEY: "",
      OSRM_URL: "http://127.0.0.1:9",
      NOMINATIM_URL: "http://127.0.0.1:9",
    },
  },
});
