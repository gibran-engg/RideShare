import { test, expect } from "@playwright/test";
import { newPerson, POWAI, signInAs } from "./helpers";

test("a new rider verifies a phone number with the demo code and reaches the map", async ({ browser }) => {
    const { context, page } = await newPerson(browser, POWAI);
    await signInAs(page, "newrider@example.test");

    // Profile: name and phone.
    await page.locator("#name").fill("Kabir Newrider");
    await page.locator("#phone").fill("98765 43210");
    await page.getByRole("button", { name: /continue|send|next/i }).click();

    // The demo shows the SMS code on screen (a real deployment would text it).
    const note = page.getByText(/development:/i);
    await expect(note).toBeVisible();
    const code = ((await note.textContent()) ?? "").match(/\b(\d{6})\b/)?.[1];
    expect(code).toBeTruthy();

    // A wrong code is refused, the right one lets the rider in.
    const wrong = code === "000000" ? "111111" : "000000";
    await page.getByLabel("SMS code").fill(wrong);
    await page.getByRole("button", { name: /verify|confirm|continue/i }).first().click();
    await expect(page.getByText(/not correct/i).first()).toBeVisible();

    await page.getByLabel("SMS code").fill(code!);
    await page.getByRole("button", { name: /verify|confirm|continue/i }).first().click();
    await expect(page.getByRole("heading", { name: /where to/i })).toBeVisible();
    await context.close();
});
