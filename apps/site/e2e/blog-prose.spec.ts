import { test, expect } from '@playwright/test';

// Article markdown needs real heading, list and code block styles, and must not widen the page.
for (const width of [1440, 390]) {
  test(`blog article styles ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/blog/the-complete-guide-to-email-deliverability-for-ai-generated-cold-outreach');
    const styles = await page.evaluate(() => {
      const css = (selector: string) => getComputedStyle(document.querySelector(`.prose ${selector}`)!);
      return {
        headingScale: parseFloat(css('h2').fontSize) / parseFloat(css('p').fontSize),
        bullets: css('ul').listStyleType,
        paragraphGap: parseFloat(css('p').marginBottom),
        overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
      };
    });
    expect(styles.headingScale).toBeGreaterThan(1.2);
    expect(styles.bullets).toBe('disc');
    expect(styles.paragraphGap).toBeGreaterThan(0);
    expect(styles.overflowX, 'page scrolls sideways').toBe(false);

    const link = page.locator('.prose a').first();
    const colour = () => link.evaluate((el) => getComputedStyle(el).color);
    const resting = await colour();
    await page.locator('.prose p').first().hover();
    expect(await colour(), 'links change colour only when hovered themselves').toBe(resting);
    await link.hover();
    expect(await colour()).not.toBe(resting);

    const table = page.getByRole('region', { name: 'Table' }).first();
    await table.focus();
    await expect(table).toBeFocused();
    expect(await table.locator('table').evaluate((el) => getComputedStyle(el).display)).toBe('table');
  });
}
