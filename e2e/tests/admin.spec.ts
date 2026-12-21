import { test, expect } from "@playwright/test";

test("an admin signs in through the admin site and sees the platform overview", async ({ page }) => {
    await page.goto("/admin");
    // Not signed in: the admin site asks for sign-in.
    await page.getByRole("link", { name: /sign in|continue/i }).or(page.getByRole("button", { name: /sign in|continue/i })).first().click();
    await page.locator("form.account", { has: page.locator('input[name="email"][value="admin@example.test"]') }).getByRole("button").click();
    await expect(page.getByRole("heading", { name: /good to see you/i })).toBeVisible();

    // The pages an admin uses every day open without errors.
    for (const path of ["/admin/drivers", "/admin/rides", "/admin/users", "/admin/payments"]) {
        const res = await page.goto(path);
        expect(res?.status(), path).toBe(200);
    }
});
