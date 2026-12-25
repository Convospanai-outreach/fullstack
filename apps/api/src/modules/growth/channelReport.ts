// All-channel report: the leads a team got in a period, by channel, and what they reached before it ended. Definitions
// are in docs/product/METRICS.md. Everything is counted in Postgres, two queries per period. The lead query asks yes/no
// questions about each lead (EXISTS), so several emails, replies or meetings can't count a lead or its value twice.
import { Prisma } from "@prisma/client";
import { CLOSED_LEAD_STATUSES, CLOSED_PIPELINE_STATES } from "@/lib/crm/journeyState";
import { prisma } from "@/lib/db";
import { optedOutStatuses } from "@/lib/leadOptOut";
import { LOST_PIPELINE_STATE, LOST_STATUSES, SENT_EMAIL_STATUSES, WON_PIPELINE_STATE, WON_STATUSES } from "@/modules/analytics/service/analyticsService";
import { DECISION } from "@/modules/lead-check/leadCheckQuery";
import { CHANNELS, channelFor, type ChannelKey } from "./channels";
import { previousPeriod, type Period } from "./period";
import { RATE_MINIMUM, rate } from "./rate";

export { RATE_MINIMUM, rate };

const COUNTS = ["leads", "contacted", "replied", "meetings", "won", "dealValue"] as const;
const REACHED = ["contacted", "replied", "meetings", "won"] as const;

// LinkedIn has no message record of its own: a person marks outreach and replies in the extension or on the lead page.
// Same rule as the Home overview (apps/web/src/app/api/dashboard/overview/route.ts): a marked reply is contact too.
const LINKEDIN_REPLIED = "LINKEDIN_REPLIED";
const LINKEDIN_CONTACTED = ["LINKEDIN_OUTREACH_DONE", "LINKEDIN_CONTACTED", LINKEDIN_REPLIED];

/** `amount` is in the currency's smallest unit (paise, cents). */
export type Money = { currency: string; amount: number };
export type ChannelNumbers = Record<(typeof COUNTS)[number], number> & {
    orderRevenue: Money[];
    /** Percent of the leads that reached each step, or null when there are too few leads for a rate. */
    rates: Record<(typeof REACHED)[number], number> | null;
};
type Compared<T> = { current: T; previous: T };
export type ChannelReport = {
    period: Period;
    previousPeriod: Period;
    channels: Array<{ key: ChannelKey; label: string } & Compared<ChannelNumbers>>;
    totals: Compared<ChannelNumbers>;
    /** New leads marked won with no win date. They are in no `won` or `dealValue`. */
    undatedWins: Compared<number>;
    /** Paid orders in the period with no lead, or whose lead was not created in it. They are in no channel. */
    otherOrderRevenue: Compared<Money[]>;
};

type LeadRow = Record<(typeof COUNTS)[number] | "undatedWins", number> & { source: string | null; csvImported: boolean };
type OrderRow = Money & { source: string | null; csvImported: boolean; fromNewLead: boolean };

// The CSV importer leaves the source empty for rows with an email (see channels.ts).
const CSV_IMPORTED = Prisma.sql`(COALESCE(trim(l.source), '') = '' AND EXISTS (
    SELECT 1 FROM "LeadDataSource" d WHERE d."leadId" = l.id AND d.source = 'CSV_IMPORT'))`;

// The rules for contacted, replied, met and won, about one lead (l). Every growth number uses these. `inTime` says which
// dates count. The tables without a team column (Email, Message, LeadActivity, LeadDataSource) are only read through a
// lead that is already limited to the team.
type InTime = (column: Prisma.Sql) => Prisma.Sql;

export const contactedSql = (teamId: string, inTime: InTime) => Prisma.sql`(
                   -- An email counts from its SENT event: its row can be a draft written earlier. Older rows have no event.
                   EXISTS (
                       SELECT 1 FROM "Email" e
                       CROSS JOIN LATERAL (
                           SELECT COALESCE(MIN(ev."createdAt"), e."createdAt") AS sent_at
                           FROM "EmailEvent" ev
                           WHERE ev."emailId" = e.id AND ev."teamId" = ${teamId} AND ev.type = 'SENT'
                       ) s
                       WHERE e."leadId" = l.id AND e.status IN (${Prisma.join(SENT_EMAIL_STATUSES)}) AND ${inTime(Prisma.sql`s.sent_at`)}
                   ) OR EXISTS (
                       -- Only a recorded send: the inbox reply route saves its row, with no status, before anything goes out.
                       SELECT 1 FROM "Message" m
                       WHERE m."leadId" = l.id AND m.direction = 'OUTBOUND' AND m.status = 'sent' AND ${inTime(Prisma.sql`m."createdAt"`)}
                   ) OR EXISTS (
                       SELECT 1 FROM "WhatsAppMessage" w
                       WHERE w."leadId" = l.id AND w.direction = 'OUTBOUND' AND w.status <> 'failed' AND ${inTime(Prisma.sql`w."createdAt"`)}
                   ) OR EXISTS (
                       SELECT 1 FROM "LeadActivity" a
                       WHERE a."leadId" = l.id AND a.type IN (${Prisma.join(LINKEDIN_CONTACTED)}) AND ${inTime(Prisma.sql`a."createdAt"`)}
                   ))`;

// Every place a reply is saved, with its date.
const REPLIES = [
    { table: Prisma.sql`"Email"`, date: Prisma.sql`r."repliedAt"`, is: Prisma.sql`TRUE` },
    // AI agents save their notes as inbound messages; those are not replies.
    { table: Prisma.sql`"Message"`, date: Prisma.sql`r."createdAt"`, is: Prisma.sql`r.direction = 'INBOUND' AND r.platform <> 'INTERNAL_NOTE'` },
    // Dated by createdAt: Meta's own timestamp is from before the first message created the lead.
    { table: Prisma.sql`"WhatsAppMessage"`, date: Prisma.sql`r."createdAt"`, is: Prisma.sql`r.direction = 'INBOUND'` },
    { table: Prisma.sql`"LeadActivity"`, date: Prisma.sql`r."createdAt"`, is: Prisma.sql`r.type = ${LINKEDIN_REPLIED}` },
];

export const repliedSql = (inTime: InTime) => Prisma.sql`(${Prisma.join(
    REPLIES.map(({ table, date, is }) => Prisma.sql`EXISTS (SELECT 1 FROM ${table} r WHERE r."leadId" = l.id AND ${is} AND ${inTime(date)})`),
    " OR ",
)})`;

/** The team's leads that replied in a period, each once. Starts from the replies: asking every lead the team ever had is slow. */
export const repliedLeadsSql = (teamId: string, inPeriod: InTime) => Prisma.join(
    REPLIES.map(({ table, date, is }) => Prisma.sql`
        SELECT l.id FROM ${table} r JOIN "Lead" l ON l.id = r."leadId" AND l."teamId" = ${teamId} WHERE ${is} AND ${inPeriod(date)}`),
    " UNION ",
);

export const metSql = (teamId: string, inTime: InTime) => Prisma.sql`EXISTS (
                       SELECT 1 FROM "Meeting" m WHERE m."leadId" = l.id AND m."teamId" = ${teamId} AND ${inTime(Prisma.sql`m."createdAt"`)}
                   )`;

export const IS_WON = Prisma.sql`(l.status IN (${Prisma.join(WON_STATUSES)}) OR l."pipelineState" = ${WON_PIPELINE_STATE})`;

/** In either spelling, like a win. A lead marked both is won. */
export const IS_LOST = Prisma.sql`((l.status IN (${Prisma.join(LOST_STATUSES)}) OR l."pipelineState" = ${LOST_PIPELINE_STATE}) AND NOT ${IS_WON})`;

export const IS_OPEN = Prisma.sql`(l.status NOT IN (${Prisma.join([...CLOSED_LEAD_STATUSES])}) AND l."pipelineState" NOT IN (${Prisma.join([...CLOSED_PIPELINE_STATES])}))`;

/** A lead that became Hot, has a meeting or was won. Everyone else is only a lead. */
export const dealSql = (teamId: string) => Prisma.sql`(l."hotAt" IS NOT NULL OR ${IS_WON} OR ${metSql(teamId, () => Prisma.sql`TRUE`)})`;

/** Any of the signs that this lead (l) must not be contacted: its own state, the team's list, withdrawn consent, or a person's no. */
export const doNotContactSql = (teamId: string) => Prisma.sql`(
    lower(l.status) IN (${Prisma.join(optedOutStatuses())})
    OR l."pipelineState" IN ('UNSUBSCRIBED', 'BOUNCED')
    -- Two lists read once for the whole query: looking each lead up in the team's list is slow when both are long.
    OR l.id IN (SELECT s."leadId" FROM "SuppressionEntry" s WHERE s."teamId" = ${teamId} AND s."leadId" IS NOT NULL)
    OR COALESCE(lower(trim(l.email)) IN (SELECT lower(s.email) FROM "SuppressionEntry" s WHERE s."teamId" = ${teamId}), FALSE)
    OR EXISTS (SELECT 1 FROM "LeadActivity" a WHERE a."leadId" = l.id AND a.type = 'LINKEDIN_OPT_OUT')
    -- The newest row for a channel decides. An INBOUND_REPLY row is a reply window, not consent (consentChannels.ts).
    OR EXISTS (
        SELECT 1 FROM (
            SELECT DISTINCT ON (c.channel) c.status FROM "ConsentLedger" c
            WHERE c."leadId" = l.id AND c.purpose <> 'INBOUND_REPLY' ORDER BY c.channel, c."grantedAt" DESC
        ) newest WHERE newest.status = 'REVOKED')
    -- A person said no to this lead for the audience it has now.
    OR EXISTS (
        SELECT 1 FROM "LeadCheck" k
        JOIN "Campaign" c ON c.id = l."campaignId" AND c."teamId" = ${teamId} AND c."icpId" = k."icpId"
        WHERE k."leadId" = l.id AND k."teamId" = ${teamId} AND ${DECISION} = 'REJECT'))`;

/** For a new lead: only what happened from the moment it was created until the period ended counts. */
export const sinceCreated = (to: Date): InTime => (column) => Prisma.sql`${column} >= l."createdAt" AND ${column} < ${to}`;

function leadRows(teamId: string, { from, to }: Period) {
    const inTime = sinceCreated(to);
    return prisma.$queryRaw<LeadRow[]>(Prisma.sql`
        WITH new_leads AS (
            SELECT l.source,
                   l.value,
                   l."wonAt",
                   ${CSV_IMPORTED} AS csv_imported,
                   ${contactedSql(teamId, inTime)} AS contacted,
                   ${repliedSql(inTime)} AS replied,
                   ${metSql(teamId, inTime)} AS met,
                   ${IS_WON} AS is_won,
                   (${inTime(Prisma.sql`l."wonAt"`)}) AS won_in_time
            FROM "Lead" l
            WHERE l."teamId" = ${teamId} AND l."createdAt" >= ${from} AND l."createdAt" < ${to}
        )
        SELECT source,
               csv_imported AS "csvImported",
               COUNT(*)::int AS leads,
               COUNT(*) FILTER (WHERE contacted)::int AS contacted,
               COUNT(*) FILTER (WHERE replied)::int AS replied,
               COUNT(*) FILTER (WHERE met)::int AS meetings,
               COUNT(*) FILTER (WHERE is_won AND won_in_time)::int AS won,
               COUNT(*) FILTER (WHERE is_won AND "wonAt" IS NULL)::int AS "undatedWins",
               COALESCE(SUM(value) FILTER (WHERE is_won AND won_in_time), 0)::float8 AS "dealValue"
        FROM new_leads
        GROUP BY 1, 2
    `);
}

// Each order meets at most one lead, so no amount repeats. An order may be older than its lead: checkout creates the
// lead from the payment. Currencies are saved as typed, so "inr" and "INR" are one. Refunds are taken off.
function orderRows(teamId: string, { from, to }: Period) {
    return prisma.$queryRaw<OrderRow[]>(Prisma.sql`
        SELECT l.id IS NOT NULL AS "fromNewLead",
               l.source,
               ${CSV_IMPORTED} AS "csvImported",
               upper(o.currency) AS currency,
               SUM(o.amount - o."refundedAmount")::float8 AS amount
        FROM "Order" o
        LEFT JOIN "Lead" l ON l.id = o."leadId" AND l."teamId" = ${teamId} AND l."createdAt" >= ${from} AND l."createdAt" < ${to}
        WHERE o."teamId" = ${teamId} AND o.status = 'CAPTURED' AND o."createdAt" >= ${from} AND o."createdAt" < ${to}
        GROUP BY 1, 2, 3, 4
    `);
}

function sumMoney(rows: Money[]): Money[] {
    const byCurrency = new Map<string, number>();
    for (const { currency, amount } of rows) byCurrency.set(currency, (byCurrency.get(currency) ?? 0) + amount);
    return [...byCurrency].map(([currency, amount]) => ({ currency, amount })).sort((a, b) => a.currency.localeCompare(b.currency));
}

function numbersFrom(leads: LeadRow[], orders: OrderRow[]): ChannelNumbers {
    const counts = Object.fromEntries(COUNTS.map((key) => [key, leads.reduce((sum, row) => sum + row[key], 0)])) as Record<(typeof COUNTS)[number], number>;
    const rates = Object.fromEntries(REACHED.map((key) => [key, rate(counts[key], counts.leads)])) as Record<(typeof REACHED)[number], number>;
    return { ...counts, orderRevenue: sumMoney(orders), rates: counts.leads < RATE_MINIMUM ? null : rates };
}

async function countPeriod(teamId: string, period: Period) {
    const [leads, orders] = await Promise.all([leadRows(teamId, period), orderRows(teamId, period)]);
    const own = orders.filter((row) => row.fromNewLead);
    return {
        channel: (key: ChannelKey) => {
            const inChannel = (row: LeadRow | OrderRow) => channelFor(row.source, row.csvImported) === key;
            return numbersFrom(leads.filter(inChannel), own.filter(inChannel));
        },
        totals: numbersFrom(leads, own),
        undatedWins: leads.reduce((sum, row) => sum + row.undatedWins, 0),
        otherOrderRevenue: sumMoney(orders.filter((row) => !row.fromNewLead)),
    };
}

export async function getChannelReport(teamId: string, period: Period, now: Date): Promise<ChannelReport> {
    const before = previousPeriod(period, now);
    const [current, previous] = await Promise.all([countPeriod(teamId, period), countPeriod(teamId, before)]);
    return {
        period,
        previousPeriod: before,
        channels: CHANNELS.map(({ key, label }) => ({ key, label, current: current.channel(key), previous: previous.channel(key) })),
        totals: { current: current.totals, previous: previous.totals },
        undatedWins: { current: current.undatedWins, previous: previous.undatedWins },
        otherOrderRevenue: { current: current.otherOrderRevenue, previous: previous.otherOrderRevenue },
    };
}
