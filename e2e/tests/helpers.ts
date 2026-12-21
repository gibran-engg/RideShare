import { expect } from "@playwright/test";
import type { Browser, BrowserContext, Page } from "@playwright/test";

/** Real places in Mumbai, so the browser's "my location" is where a rider or driver would be. */
export const POWAI = { latitude: 19.1176, longitude: 72.906 };
export const GHATKOPAR = { latitude: 19.0863, longitude: 72.9081 };

/** A fresh browser profile (own sign-in, like a separate device) sitting at `location`. */
export async function newPerson(browser: Browser, location = POWAI): Promise<{ context: BrowserContext; page: Page }> {
    const context = await browser.newContext({
        geolocation: location,
        permissions: ["geolocation"],
        viewport: { width: 430, height: 900 }
    });
    return { context, page: await context.newPage() };
}

/** Demo sign-in: "Try the demo", then pick a test account on the dev sign-in page. */
export async function signInAs(page: Page, email: string): Promise<void> {
    await page.goto("/");
    await page.getByRole("button", { name: /try the demo/i }).click();
    // Each account is a small form with the email in a hidden field (exact match: "rider@" is also inside "newrider@").
    await page.locator("form.account", { has: page.locator(`input[name="email"][value="${email}"]`) }).getByRole("button").click();
    await page.waitForURL((url) => !url.pathname.startsWith("/oauth") && url.pathname !== "/auth", { timeout: 30_000 });
}

export { expect };
