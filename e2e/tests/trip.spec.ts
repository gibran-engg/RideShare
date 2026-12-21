import { test, expect } from "@playwright/test";
import { GHATKOPAR, newPerson, POWAI, signInAs } from "./helpers";

/**
 * The whole product in one story, with two people in two browsers: a rider books, a driver goes
 * online and accepts, the OTP starts the trip, the driver completes it, and both see the result.
 */
test("a rider books, a driver takes the trip with the OTP, and the receipt shows the fare", async ({ browser }) => {
    const rider = await newPerson(browser, POWAI);
    const driver = await newPerson(browser, GHATKOPAR);

    // ---- Rider: book a car from where they are to Work (saved place) ----
    await signInAs(rider.page, "rider@example.test");
    await expect(rider.page.getByRole("heading", { name: /where to/i })).toBeVisible();
    await rider.page.getByRole("button", { name: /work/i }).first().click();
    const book = rider.page.getByRole("button", { name: /^book car/i });
    await expect(book).toBeVisible({ timeout: 30_000 });
    const fareText = (await book.textContent()) ?? "";
    await book.click();
    await expect(rider.page.getByText(/finding your driver/i)).toBeVisible();

    // ---- Driver: go online, see the request, accept ----
    await signInAs(driver.page, "driver@example.test");
    await driver.page.getByRole("button", { name: /^go online/i }).click();
    await expect(driver.page.getByText(/you're online/i)).toBeVisible();
    await driver.page.getByRole("button", { name: /^accept$/i }).first().click();
    await expect(rider.page.getByText(/is on the way/i)).toBeVisible();

    // ---- Driver arrives, the rider gets the OTP ----
    await driver.page.getByRole("button", { name: /i've arrived/i }).click();
    const otpLabel = await rider.page.getByLabel(/^OTP \d \d \d \d$/).getAttribute("aria-label");
    const otp = (otpLabel ?? "").replace(/\D/g, "");
    expect(otp).toMatch(/^\d{4}$/);

    // A wrong code is refused; the right one starts the trip.
    const wrong = otp === "0000" ? "1111" : "0000";
    await driver.page.getByLabel(/4-digit otp/i).fill(wrong);
    await driver.page.getByRole("button", { name: /start trip/i }).click();
    await expect(driver.page.getByText(/doesn't match/i)).toBeVisible();
    await driver.page.getByLabel(/4-digit otp/i).fill(otp);
    await driver.page.getByRole("button", { name: /start trip/i }).click();

    // ---- Trip: the driver completes it ----
    await driver.page.getByRole("button", { name: /complete trip/i }).click();

    // ---- Rider rates (or skips), then the trip is in history with the quoted fare ----
    const skip = rider.page.getByRole("button", { name: /^skip$/i });
    await expect(skip).toBeVisible({ timeout: 30_000 });
    await skip.click();
    await rider.page.goto("/history");
    // The newest trip is first: Work is BKC in the demo data, and the fare is exactly the price quoted at booking.
    const newest = rider.page.locator("a, div").filter({ hasText: /BKC/ }).filter({ hasText: /Completed/ }).first();
    await expect(newest).toBeVisible();
    const fare = fareText.match(/₹\s?[\d,]+/)?.[0];
    expect(fare).toBeTruthy();
    await expect(newest).toContainText(fare!);

    await rider.context.close();
    await driver.context.close();
});
