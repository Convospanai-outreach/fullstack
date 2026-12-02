import { expect, test } from "@playwright/test";

const publicPages = ["/", "/pricing", "/industries", "/contact", "/privacy"];

test("homepage industry links name their destinations", async ({ page }) => {
    await page.goto("/");
    const links = page.getByRole("region", { name: /Every industry has a buying window/ }).getByRole("link");
    await expect(links).toHaveCount(6);
    await expect(links).toHaveText([
        "Explore Cybersecurity & MSSPs",
        "Explore Managed IT & cloud (MSPs)",
        "Explore SAP & ERP partners",
        "Explore GCC workplace services",
        "Explore Staffing & recruitment",
        "Explore Privacy, DPDP & IT consulting",
    ]);
    await expect(links.first()).toHaveAttribute("href", "/industries/cybersecurity");
});

test("homepage shows each workflow step's photo, described and loaded", async ({ page }) => {
    await page.goto("/");
    // The six CMS step photos appear across the feature sections and the closing band.
    const photos = page.locator("picture.phx-photo img");
    await expect(photos).toHaveCount(6);
    for (let i = 0; i < 6; i++) {
        const photo = photos.nth(i);
        await expect(photo).toHaveAttribute("alt", /\S/);
        await photo.scrollIntoViewIfNeeded();
        await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
    }
});

test("homepage pilot form opens with the entered email", async ({ page }) => {
    await page.route("**/api/invite-requests", (route) => route.abort());
    await page.goto("/");
    const pilotForm = page.getByRole("heading", { name: "Tell us about your team" });
    await expect(pilotForm).toHaveCount(0);
    await page.getByRole("button", { name: "Business / Team" }).click();
    await page.getByLabel("Email address", { exact: true }).fill("pilot@example.test");
    await page.getByRole("button", { name: /Explore my pilot/ }).click();
    await expect(pilotForm).toBeVisible();
    await expect(page.locator(".ph-pilot input[type=email]")).toHaveValue("pilot@example.test");
});

for (const path of publicPages) {
    test(`public smoke: ${path} renders and supports navigation`, async ({ page }) => {
        await page.route("**/api/proxy/billing/plans*", (route) =>
            route.fulfill({ status: 200, json: {} }),
        );

        const response = await page.goto(path);
        expect(response?.status()).toBe(200);
        await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();

        const origin = new URL(page.url()).origin;
        const legal = path === "/privacy"
            ? { path: "/terms", title: "Terms & Conditions" }
            : { path: "/privacy", title: "Privacy Policy" };

        await page.locator(`footer a[href="${legal.path}"]`).click();
        await expect(page).toHaveURL(origin + legal.path, { timeout: 30_000 });
        await expect(page.getByRole("heading", { level: 1, name: legal.title, exact: true })).toBeVisible({ timeout: 30_000 });

        await page.locator('nav a[href="/"]:visible').click();
        await expect(page).toHaveURL(origin + "/", { timeout: 30_000 });
        await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible({ timeout: 30_000 });
    });
}
