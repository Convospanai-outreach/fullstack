import { createPiiMasker } from '@/lib/ai/piiMask';
import { prisma } from '@/lib/db';
import type { McpOutcome } from './actions';

// What a connected AI app may see of a tool's result. Each tool lists the fields it returns and everything else is
// left out, so a field (or tool) added later stays hidden until it is listed here. Names, contact details, notes and
// message text are never listed: names inside free text cannot be caught reliably, so that text is not returned.
// Unlike maskForLLM, this does not depend on LLM_PII_MASKING.

export const HIDDEN = '[hidden]';
type Row = Record<string, unknown>;
const isRow = (value: unknown): value is Row => typeof value === 'object' && value !== null && !Array.isArray(value);
const rows = (value: unknown) => (Array.isArray(value) ? value.filter(isRow) : []);

const PROFILE_URL = /(?:https?:\/\/)?(?:[\w-]+\.)*linkedin\.com\/(?:in|pub|sales)\/[^\s"'<>)]+/gi;
// piiMask.ts covers Indian mobiles. These are +country numbers, and 3-3-4 numbers such as (555) 010-1234.
const OTHER_PHONE = /\+\d[\d\s().-]{6,}\d|(?<!\d)\(?\d{3}\)?[\s.-]?\d{3}[\s.-]\d{4}(?!\d)/g;

/** Text the team wrote about its own work: kept, without contact details or the names given. */
function text(value: unknown, names: unknown[] = []) {
  if (typeof value !== 'string') return null;
  const masker = createPiiMasker({ names: names.filter((name): name is string => typeof name === 'string') });
  return masker.mask(value.replace(PROFILE_URL, HIDDEN)).replace(/<[A-Z]+_\d+_[0-9a-f]{8}>/g, HIDDEN).replace(OTHER_PHONE, HIDDEN);
}

/** Ids, statuses, dates, counts and flags. A value holding an email address is not one of those. */
function plain(value: unknown) {
  if (!['string', 'number', 'boolean'].includes(typeof value)) return null;
  return typeof value === 'string' && value.includes('@') ? HIDDEN : value;
}

function pick(source: unknown, plainFields: string[], textFields: string[] = [], names: unknown[] = []): Row {
  const row = isRow(source) ? source : {};
  return Object.fromEntries([
    ...plainFields.filter(field => field in row).map(field => [field, plain(row[field])]),
    ...textFields.filter(field => field in row).map(field => [field, text(row[field], names)]),
  ]);
}

const page = (source: unknown, show: (row: Row) => Row): Row => ({
  ...pick(source, ['limit', 'offset', 'hasMore', 'contentPolicy']), items: rows(isRow(source) ? source.items : []).map(show),
});
const numbers = (source: unknown): Row => Object.fromEntries(Object.entries(isRow(source) ? source : {})
  .filter(([, value]) => typeof value === 'number'));
// A company or job title can hold the person's own name ("Priya Nair Consulting").
const lead = (row: unknown) => pick(row, ['id', 'status', 'pipelineState', 'campaignId', 'value', 'replyOutcome', 'createdAt', 'updatedAt'],
  ['company', 'jobTitle'], isRow(row) ? [row.fullName] : []);
const campaign = (row: unknown) => pick(row, ['id', 'status', 'icpId', 'draftGenerationMode', 'targetCount', 'completedCount', 'createdAt', 'updatedAt'],
  ['name', 'description']);
const meeting = (row: Row) => pick(row, ['id', 'startTime', 'endTime', 'leadId']);
/** A change echoes the saved record; the app only needs to know which record it was and where it stands. */
const written = (data: Row): Row =>
  pick([data.data, data.draft, data.campaign, data.lead, data.meeting, data.template].find(isRow) ?? data, ['id', 'status', 'pipelineState']);

const SHOW: Record<string, (data: Row) => Row> = {
  list_campaigns: data => page(data, campaign),
  get_campaign: data => ({ campaign: campaign(data.campaign), leads: page(data.leads, lead) }),
  list_leads: data => page(data, lead),
  get_lead: lead,
  get_lead_timeline: data => page(data, row => pick(row, ['id', 'channel', 'type', 'createdAt'])),
  get_pipeline_stats: data => numbers(data.data),
  list_tasks: data => page(data, row => pick(row, ['id', 'leadId', 'userId', 'status', 'priority', 'dueDate', 'createdAt'])),
  list_meetings: data => page(data, meeting),
  get_inbox: data => ({
    replies: page(data.replies, row => pick(row, ['id', 'leadId', 'platform', 'isRead', 'createdAt'], ['company'], [row.leadName])),
    nudges: page(data.nudges, row => pick(row, ['id', 'leadId', 'nudgeType', 'createdAt'])),
    meetings: page(data.meetings, meeting),
  }),
  get_inbox_counts: numbers,
  get_lead_thread: data => ({ lead: lead(data.lead),
    messages: page(data.messages, row => pick(row, ['id', 'direction', 'platform', 'createdAt'])) }),
  list_templates: data => page(data, row => pick(row, ['id', 'bodyTruncated', 'updatedAt'], ['name', 'subject', 'body'])),
  list_knowledge_bases: data => page(data, row => pick(row, ['id', 'createdAt', 'updatedAt'], ['name', 'description'])),
  get_knowledge_items: data => page(data, row => pick(row, ['id', 'knowledgeBaseId', 'createdAt'])),
  list_workflows: data => page(data, row => pick(row, ['id', 'triggerType', 'isActive', 'nodeCount', 'createdAt', 'updatedAt'], ['name', 'description'])),
  get_funnel_analytics: numbers,
  get_campaign_analytics: data => ({ ...pick(data, ['campaignId', 'status', 'totalLeads', 'targetCount', 'completedCount', 'completionRate',
    'statusGroupsLimitedTo', 'createdAt', 'updatedAt'], ['campaignName']),
    leadsByStatus: numbers(data.leadsByStatus), timelineData: numbers(data.timelineData) }),
  list_icps: data => page(data, row => pick(row, ['id', 'status', 'criteriaTruncated', 'updatedAt'], ['name', 'description', 'criteriaPreview'])),
  list_pending_approvals: data => page(data, row => pick(row, ['id', 'requesterId', 'actionType', 'entityType', 'entityId', 'status', 'tier', 'createdAt'])),
  // Written only from text the agent itself supplied; reads no workspace record.
  generate_message_preview: data => ({ result: typeof data.result === 'string' ? data.result : null }),
  create_campaign: written, update_campaign_details: written, create_lead: written, update_lead: written, record_channel_activity: written,
  move_lead_stage: written, create_task: written, record_meeting: written, save_inbox_draft: written, create_template: written,
  create_knowledge_base: written,
};

// A handler's own error text can name a person, so only the kind of failure is passed on.
const REASONS: Record<number, string> = {
  400: 'The request was not valid.', 402: 'The workspace does not have enough credits.', 403: 'This is not permitted.',
  404: 'Not found in this workspace.', 409: 'The record’s current state does not allow this.', 429: 'Too many requests. Try again later.',
};

function failure(status: number) {
  if (status >= 500) return 'The operation failed. Check the app state before retrying a change.';
  if (status >= 400) return `${REASONS[status] ?? 'The request failed.'} Open CraftMyFunnel for details.`;
  return 'Result exceeds the agent response limit. Use narrower filters or inspect this record in CraftMyFunnel.';
}

/** Whether this workspace's admin lets connected apps see real lead details. Anything but a clear yes means hidden. */
async function leadDetailsShared(teamId: string): Promise<boolean> {
  try {
    const policy = await prisma.organizationPolicy.findUnique({ where: { organizationId: teamId }, select: { mcpShareLeadDetails: true } });
    return policy?.mcpShareLeadDetails === true;
  } catch { return false; }
}

/** The outcome a connected app may see. Read on every call, so turning sharing off takes effect at once, saved results included. */
export async function applyLeadPrivacy(teamId: string, tool: string, webOrigin: string, outcome: McpOutcome): Promise<McpOutcome> {
  return (await leadDetailsShared(teamId)) ? outcome : hideLeadDetails(tool, webOrigin, outcome);
}

/** A tool's outcome with personal data left out. Fails closed: if that cannot be done, no data is returned. */
export function hideLeadDetails(tool: string, webOrigin: string, outcome: McpOutcome): McpOutcome {
  const { status, data } = outcome.structuredContent;
  if (data === undefined) return outcome; // Our own message (waiting for review, expired), not a tool's result.
  let isError = outcome.isError;
  let shown: Row;
  try {
    shown = isError ? { error: failure(status), operationStatus: status } : {
      ...SHOW[tool]!(isRow(data) ? data : {}),
      notice: `Names, contact details, notes and message text are hidden from connected apps. Hidden does not mean empty: never guess or fill them in. Ask the user to open ${webOrigin}/leads/<lead id> to see a lead.`,
    };
  } catch {
    isError = true;
    shown = { error: 'Personal data could not be hidden, so the result was not returned. Inspect this record in CraftMyFunnel.', operationStatus: status };
  }
  return { ...outcome, isError, content: [{ type: 'text', text: JSON.stringify(shown) }], structuredContent: { status, data: shown } };
}
