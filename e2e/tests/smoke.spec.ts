import { test, expect } from "@playwright/test";
import { newPerson, signInAs } from "./helpers";

test("the welcome page offers the demo and loads without errors", async ({ page }) => {
    const problems: string[] = [];
    page.on("pageerror", (err) => problems.push(err.message));
    page.on("console", (msg) => {
        // A blocked script or style from our own Content-Security-Policy would show up here.
        if (msg.type() === "error" && /content security policy|refused to/i.test(msg.text())) problems.push(msg.text());
    });

    await page.goto("/");
    await expect(page.getByRole("button", { name: /try the demo/i })).toBeVisible();
    expect(problems).toEqual([]);
});

test("the admin site and the API answer behind the same address", async ({ request }) => {
    const health = await request.get("/api/v1/health");
    expect(health.ok()).toBeTruthy();

    const login = await request.get("/admin/login");
    expect(login.ok()).toBeTruthy();
    expect(await login.text()).toContain("Admin sign-in");

    const headers = (await request.get("/")).headers();
    expect(headers["content-security-policy"]).toContain("default-src 'self'");
    expect(headers["x-content-type-options"]).toBe("nosniff");
});

test("a rider can sign in and sees where-to", async ({ browser }) => {
    const { context, page } = await newPerson(browser);
    await signInAs(page, "rider@example.test");
    await expect(page.getByRole("heading", { name: /where to/i })).toBeVisible();
    await context.close();
});
