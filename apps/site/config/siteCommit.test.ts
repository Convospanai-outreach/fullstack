import { afterEach, describe, expect, it, vi } from 'vitest';

// The site deploy workflow reads this header to tell which build a page came from.
const commitHeader = async () => {
    vi.resetModules();
    const { default: config } = await import('../next.config.mjs');
    const rules = await (config as { headers: () => Promise<{ source: string; headers: { key: string; value: string }[] }[]> }).headers();
    return rules.find(rule => rule.source === '/:path*')!.headers.find(header => header.key === 'X-Site-Commit')?.value;
};

afterEach(() => vi.unstubAllEnvs());

describe('X-Site-Commit', () => {
    it('names the commit Render built every page from', async () => {
        vi.stubEnv('RENDER_GIT_COMMIT', 'abc123');
        expect(await commitHeader()).toBe('abc123');
    });

    it('is left out where there is no commit to name', async () => {
        vi.stubEnv('RENDER_GIT_COMMIT', '');
        expect(await commitHeader()).toBeUndefined();
    });
});
