// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { getRobotsTxt } from '@/app/robots';
import worker from '../../../../workers/robots-txt/src/index.js';

describe('robots.txt Worker', () => {
    // Cloudflare serves the Worker's copy, so a policy change in robots.ts must reach it too.
    it('serves the same text as the site', async () => {
        expect(await worker.fetch().text()).toBe(getRobotsTxt());
    });
});
