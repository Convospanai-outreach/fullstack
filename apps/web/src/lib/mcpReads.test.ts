import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ $queryRaw: vi.fn(), organizationPolicy: { findUnique: vi.fn() } }));
vi.mock('@/lib/db', () => ({ prisma: db }));
import { readMcpWeb } from './mcpReads';

describe('list_leads search', () => {
  beforeEach(() => { vi.clearAllMocks(); db.$queryRaw.mockResolvedValue([]); });

  it.each([['hidden', null, false], ['shared', { mcpShareLeadDetails: true }, true]])('matches part of a name or email only where details are shared: %s', async (_case, policy, shared) => {
    db.organizationPolicy.findUnique.mockResolvedValue(policy);
    await readMcpWeb('list_leads', 'team-1', { search: 'pri', limit: 10, offset: 0 });
    const [parts, ...values] = db.$queryRaw.mock.calls[0] as [string[], ...unknown[]];
    const sql = parts.map((part, i) => part + (i < values.length ? JSON.stringify(values[i]) : '')).join('');
    expect(sql).toContain('"company" ILIKE "%pri%"');
    expect(sql).toContain('LOWER("fullName")=LOWER("pri"::text)');
    expect(sql).toContain('LOWER("email")=LOWER("pri"::text)');
    expect(sql).toContain(`OR (${shared}::boolean AND ("fullName" ILIKE "%pri%" OR "email" ILIKE "%pri%"))`);
    expect(sql.match(/"(fullName|email)" ILIKE/g)).toHaveLength(2); // only inside that condition
  });
});
