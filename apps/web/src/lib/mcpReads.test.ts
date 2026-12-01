import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ $queryRaw: vi.fn() }));
vi.mock('@/lib/db', () => ({ prisma: db }));
import { readMcpWeb } from './mcpReads';

describe('list_leads search', () => {
  beforeEach(() => { vi.clearAllMocks(); db.$queryRaw.mockResolvedValue([]); });

  it('matches part of a company, but a name or email only in full', async () => {
    await readMcpWeb('list_leads', 'team-1', { search: 'pri', limit: 10, offset: 0 });
    const [parts, ...values] = db.$queryRaw.mock.calls[0] as [string[], ...unknown[]];
    const sql = parts.map((part, i) => part + (i < values.length ? JSON.stringify(values[i]) : '')).join('');
    expect(sql).toContain('"company" ILIKE "%pri%"');
    expect(sql).toContain('LOWER("fullName")=LOWER("pri"::text)');
    expect(sql).toContain('LOWER("email")=LOWER("pri"::text)');
    expect(sql).not.toMatch(/"(fullName|email)" ILIKE/);
  });
});
