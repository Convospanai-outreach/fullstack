import { test, expect, type Page } from '@playwright/test';

// Google Analytics and PostHog load only after the visitor clicks Accept; Reject or no choice loads nothing.
const TRACKER_HOSTS = /google-analytics\.com|googletagmanager\.com|posthog\.com/;
const banner = (page: Page) => page.getByRole('dialog', { name: 'Cookie preferences' });

test.describe('Analytics consent', () => {
    test.use({ storageState: { cookies: [], origins: [] } });

    // Stub the tracker endpoints so the test never reaches them, while still counting every attempt.
    async function trackTrackerRequests(page: Page) {
        const urls: string[] = [];
        await page.route(TRACKER_HOSTS, async (route) => {
            urls.push(route.request().url());
            await route.fulfill({ status: 204, body: '' });
        });
        return urls;
    }

    test('sends nothing to trackers before a choice and after Reject', async ({ page }) => {
        const requests = await trackTrackerRequests(page);

        await page.goto('/');
        await expect(banner(page)).toBeVisible();
        await page.waitForTimeout(1500);
        expect(requests).toEqual([]);

        await banner(page).getByRole('button', { name: 'Reject' }).click();
        await page.goto('/pricing');
        await page.waitForTimeout(1500);
        expect(requests).toEqual([]);
        await expect(banner(page)).toBeHidden();
    });

    test('loads Google Analytics after Accept, and the choice can be changed', async ({ page }) => {
        const requests = await trackTrackerRequests(page);

        await page.goto('/');
        await banner(page).getByRole('button', { name: 'Accept' }).click();
        await expect.poll(() => requests.some((url) => /googletagmanager\.com\/gtag\/js/.test(url))).toBe(true);

        await page.getByRole('button', { name: 'Cookie settings' }).click();
        await banner(page).getByRole('button', { name: 'Reject' }).click();
        const afterWithdrawal = requests.length;
        await page.goto('/contact');
        await page.waitForTimeout(1500);
        expect(requests.length).toBe(afterWithdrawal);
    });
});
