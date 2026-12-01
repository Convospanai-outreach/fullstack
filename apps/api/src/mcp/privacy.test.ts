import { beforeEach, describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';

const db = vi.hoisted(() => ({
  auditLog: { create: vi.fn() }, $queryRaw: vi.fn(), $transaction: vi.fn(), $executeRaw: vi.fn(),
  organizationPolicy: { findUnique: vi.fn() },
  mcpToolAction: { findUnique: vi.fn(), count: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
}));
vi.mock('@/lib/db', () => ({ prisma: db }));
vi.mock('@/lib/rateLimit', () => ({ checkRateLimit: vi.fn() }));
vi.mock('next-auth/jwt', () => ({ getToken: vi.fn() }));
vi.mock('./oauth', () => ({ authenticateMcpToken: vi.fn(), registerMcpOAuth: vi.fn() }));
vi.mock('./reads', () => ({ readMcpApi: vi.fn() }));
import { MCP_OPERATIONS } from './catalog';
import { hideLeadDetails, HIDDEN } from './privacy';
import { readMcpApi } from './reads';
import { executeMcpTool } from './server';
import { actionHash } from './actions';
import { TeamRole } from '@/lib/permissions';

const origin = 'https://app.example';
const id = '61111111-9876-4111-8111-987654321098'; // holds digit runs that look like phone numbers
const at = '2026-12-01T09:30:00.000Z';
const secret = { fullName: 'Priya Nair', email: 'priya@fieldstone.example', phone: '+44 20 7946 0000', linkedIn: 'https://www.linkedin.com/in/priyanair',
  location: 'Pune', notes: 'Spoke to Priya', title: 'Call Priya Nair', snippet: 'Priya here', text: 'Priya here', content: 'Priya here', suggestion: 'Ring Priya',
  reason: 'Email to Priya Nair', sender: 'priya@fieldstone.example', createdBy: 'priya@fieldstone.example', leadName: 'Priya Nair', futureField: 'Priya Nair' };
const row = { id, leadId: id, campaignId: id, status: 'REPLIED', pipelineState: 'HOT', company: 'Nair Textiles', jobTitle: 'Head of Growth',
  value: 4200, createdAt: at, startTime: at, platform: 'EMAIL', channel: 'EMAIL', direction: 'INBOUND', ...secret };
const list = { items: [row], limit: 10, offset: 0, hasMore: false, contentPolicy: 'policy' };
// One body holding every shape a tool returns, so each tool is tried against all of it.
const everything = { ...row, ...list, campaign: { ...row, name: 'Q4', description: 'Ask priya@fieldstone.example' }, leads: list, lead: row, messages: list,
  replies: list, nudges: list, meetings: list, draft: row, data: { ...row, totalValue: 9 }, leadsByStatus: { REPLIED: 2 }, timelineData: { '2026-12-01': 2 } };
const ok = (data: unknown, status = 200) => ({ isError: false, content: [{ type: 'text' as const, text: JSON.stringify(data) }], structuredContent: { status, data } });
const show = (tool: string, data: unknown) => hideLeadDetails(tool, origin, ok(data)).structuredContent['data'] as any;

describe('hideLeadDetails', () => {
  it.each(MCP_OPERATIONS.map(op => op.name))('%s returns no name, contact detail, note or message text', tool => {
    const outcome = hideLeadDetails(tool, origin, ok(everything));
    expect(outcome.isError).toBe(false); // every tool has its own list
    const shown = JSON.stringify(outcome);
    expect(shown).not.toMatch(/priya|nair|fieldstone|7946|linkedin|pune/i);
    expect(outcome.content[0]!.text).toBe(JSON.stringify(outcome.structuredContent['data']));
  });
  it('keeps what is needed to work with a lead, with ids and dates unchanged', () => {
    expect(show('list_leads', list).items[0]).toEqual({ id, status: 'REPLIED', pipelineState: 'HOT', campaignId: id, value: 4200, createdAt: at,
      company: `${HIDDEN} Textiles`, jobTitle: 'Head of Growth' });
    expect(show('get_lead_thread', { lead: row, messages: list }).messages.items[0]).toEqual({ id, direction: 'INBOUND', platform: 'EMAIL', createdAt: at });
    expect(show('get_pipeline_stats', { success: true, data: { totalValue: 9 } }).totalValue).toBe(9);
    expect(show('get_campaign_analytics', everything)).toMatchObject({ leadsByStatus: { REPLIED: 2 }, timelineData: { '2026-12-01': 2 } });
  });
  it('says which record a change saved, whatever shape the handler answers with', () => {
    for (const body of [row, { success: true, data: row }, { draft: row }, { success: true, campaign: row, leads: [row] }, { success: true, lead: row }]) {
      expect(show('update_lead', body)).toMatchObject({ id, status: 'REPLIED', pipelineState: 'HOT' });
    }
  });
  it('keeps the team’s own text without contact details, and leaves dates and amounts alone', () => {
    const body = 'Write to sales@us.example, +44 20 7946 0000, (555) 010-1234, 98765 43210 or linkedin.com/in/priyanair by 2026-12-01 for $4,200.';
    expect(show('list_templates', { items: [{ id, name: 'Intro', body }] }).items[0].body)
      .toBe(`Write to ${HIDDEN}, ${HIDDEN}, ${HIDDEN}, ${HIDDEN} or ${HIDDEN} by 2026-12-01 for $4,200.`);
  });
  it('passes on the kind of failure but not the handler’s words', () => {
    const outcome = hideLeadDetails('update_lead', origin, { ...ok({ error: 'Priya Nair already exists' }, 409), isError: true });
    expect(outcome.structuredContent.status).toBe(409);
    expect(JSON.stringify(outcome)).not.toContain('Priya');
  });
  it('returns nothing from a tool without a list, or when hiding fails', () => {
    const broken = { get items(): never { throw new Error('boom'); } };
    for (const outcome of [hideLeadDetails('new_tool', origin, ok(everything)),
      hideLeadDetails('list_leads', origin, { isError: false, content: [], structuredContent: { status: 200, data: broken } })]) {
      expect(outcome.isError).toBe(true);
      expect(JSON.stringify(outcome)).not.toMatch(/priya/i);
    }
  });
  it('does not depend on LLM_PII_MASKING and leaves review messages as they are', () => {
    vi.stubEnv('LLM_PII_MASKING', 'off');
    expect(JSON.stringify(show('list_leads', list))).not.toContain('Priya');
    vi.unstubAllEnvs();
    const waiting = { isError: false, content: [{ type: 'text' as const, text: 'No change has been made.' }], structuredContent: { status: 202, actionId: 'a' } };
    expect(hideLeadDetails('update_lead', origin, waiting)).toBe(waiting);
  });
});

describe('executeMcpTool', () => {
  const config = { resource: 'https://api.example/mcp', issuer: 'https://api.example', webOrigin: origin };
  const principal = { grantId: 'grant-1', userId: 'user-1', teamId: 'team-1', scopes: ['cmf:read', 'cmf:write'], role: TeamRole.MEMBER, email: 'u@example.com', enterpriseRole: 'SALES_USER' };
  const requestId = '11111111-1111-4111-8111-111111111111';
  const call = (tool: string, args: Record<string, unknown>) => executeMcpTool(Fastify(), config, principal, tool, args);
  beforeEach(() => {
    vi.resetAllMocks();
    db.$transaction.mockImplementation((fn: (tx: typeof db) => unknown) => fn(db));
    db.mcpToolAction.updateMany.mockResolvedValue({ count: 1 });
    process.env['NEXTAUTH_SECRET'] = 'test-secret-for-mcp-tests';
    process.env['MCP_RELAY_SECRET'] = 'independent-test-relay-key-32-characters';
  });

  it('hides details in a read', async () => {
    vi.mocked(readMcpApi).mockResolvedValue({ status: 200, payload: JSON.stringify({ lead: row, messages: list }) });
    const result = JSON.stringify(await call('get_lead_thread', { leadId: id }));
    expect(result).toContain('Head of Growth');
    expect(result).not.toMatch(/priya/i);
  });
  it('hides details in a change’s result and in the copy saved for seven days', async () => {
    const args = { id: 'lead-1', changes: { company: 'New' } };
    db.mcpToolAction.findUnique.mockResolvedValue({ id: 'action-1', status: 'APPROVED', operation: 'update_lead', result: null,
      argumentsHash: actionHash('update_lead', JSON.stringify(args)), expiresAt: new Date(Date.now() + 60_000) });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(row))));
    const result = await call('update_lead', { requestId, ...args });
    vi.unstubAllGlobals();
    expect(result.structuredContent).toMatchObject({ status: 200, data: { id } });
    expect(JSON.stringify(result)).not.toMatch(/priya/i);
    expect(JSON.stringify(db.mcpToolAction.updateMany.mock.calls)).not.toMatch(/priya/i);
  });
  it('hides details in a result saved before this rule existed', async () => {
    const args = { id: 'lead-1', changes: { company: 'New' } };
    db.mcpToolAction.findUnique.mockResolvedValue({ id: 'action-1', status: 'SUCCEEDED', operation: 'update_lead', result: ok(row),
      argumentsHash: actionHash('update_lead', JSON.stringify(args)), expiresAt: new Date(Date.now() + 60_000) });
    expect(JSON.stringify(await call('update_lead', { requestId, ...args }))).not.toMatch(/priya/i);
  });
  it('returns details only while this workspace’s admin allows it', async () => {
    vi.mocked(readMcpApi).mockResolvedValue({ status: 200, payload: JSON.stringify({ lead: row, messages: list }) });
    const thread = async () => JSON.stringify(await call('get_lead_thread', { leadId: id }));
    db.organizationPolicy.findUnique.mockResolvedValue({ mcpShareLeadDetails: true });
    expect(await thread()).toContain('Priya Nair');
    expect(db.organizationPolicy.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: 'team-1' } }));
    for (const policy of [null, { mcpShareLeadDetails: false }, { mcpShareLeadDetails: null }]) {
      db.organizationPolicy.findUnique.mockResolvedValue(policy);
      expect(await thread()).not.toMatch(/priya/i);
    }
    db.organizationPolicy.findUnique.mockRejectedValue(new Error('database unavailable'));
    expect(await thread()).not.toMatch(/priya/i);
  });
  it('refuses to save a hidden value back over the real one, before anything is stored', async () => {
    const result = await call('update_lead', { requestId, id: 'lead-1', changes: { company: `${HIDDEN} Textiles` } });
    expect(result.structuredContent.status).toBe(400);
    expect(result.content[0]!.text).toContain('No change has been made');
    expect(db.$transaction).not.toHaveBeenCalled();
  });
});
