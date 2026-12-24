// What people's replies said, week by week, from the labels the AI saved or a person corrected. It counts messages, not
// leads. Definitions are in docs/product/METRICS.md.
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { WEEK_MS, type Period } from "./period";
import { RATE_MINIMUM, rate } from "./rate";

const WEEKS = 8;
// The channels whose replies get a label (onInboundReply). WhatsApp replies are read by AI but the label is not saved.
const LABELLED_PLATFORMS = ["EMAIL", "INSTAGRAM", "FACEBOOK"];

const GROUPS = ["interested", "question", "notInterested", "askedToStop", "notRead"] as const;
export type ReplyGroup = (typeof GROUPS)[number];

const GROUP_BY_LABEL = new Map<string | null, ReplyGroup | "away">([
    ["INTERESTED", "interested"],
    ["QUESTION", "question"],
    ["NOT_INTERESTED", "notInterested"],
    ["DNC", "askedToStop"],
    ["OOO", "away"],
]);

export type ReplyMood = {
    counts: Record<ReplyGroup, number>;
    /** The five groups together, without automatic away messages. */
    total: number;
    away: number;
    /** Percent of the total, or null when there are too few replies for a rate. */
    rates: Record<ReplyGroup, number> | null;
};
export type ReplyMoodWeek = Period & { soFar: boolean } & ReplyMood;

type LabelRow = { label: string | null; perPeriod: number[] };

// ReplyTracker.emailId holds the inbound Message's id, and its receivedAt is when the label was saved. Replies and labels
// are put in one list and grouped by message: looking up each reply's label is slow for a person with a long conversation.
function labelRows(teamId: string, periods: Period[]) {
    const inPeriods = periods.map(({ from, to }) => Prisma.sql`(m."createdAt" >= ${from} AND m."createdAt" < ${to})`);
    const clean = (column: Prisma.Sql) => Prisma.sql`NULLIF(upper(btrim(${column}, E' \t\r\n')), '')`;
    const corrected = clean(Prisma.sql`r."humanCorrection"`);
    return prisma.$queryRaw<LabelRow[]>(Prisma.sql`
        WITH replies AS MATERIALIZED (
            SELECT m.id, m."leadId", m."createdAt"
            FROM "Message" m
            JOIN "Lead" l ON l.id = m."leadId" AND l."teamId" = ${teamId}
            WHERE m.direction = 'INBOUND' AND upper(m.platform) IN (${Prisma.join(LABELLED_PLATFORMS)}) AND (${Prisma.join(inPeriods, " OR ")})
        ), rows AS (
            SELECT m.id, m."leadId", m."createdAt", NULL::text AS "labelId", NULL::text AS label, false AS corrected, NULL::timestamp AS "savedAt" FROM replies m
            UNION ALL
            SELECT r."emailId", r."leadId", NULL, r.id, COALESCE(${corrected}, ${clean(Prisma.sql`r."aiClassification"`)}), ${corrected} IS NOT NULL, r."receivedAt"
            FROM (SELECT DISTINCT "leadId" FROM replies) people JOIN "ReplyTracker" r ON r."leadId" = people."leadId"
        ), read AS (
            SELECT MAX("createdAt") AS "createdAt",
                   (array_agg(label ORDER BY corrected DESC, "savedAt" DESC, "labelId") FILTER (WHERE "labelId" IS NOT NULL))[1] AS label
            FROM rows GROUP BY id, "leadId"
        )
        SELECT m.label, json_build_array(${Prisma.join(inPeriods.map((inPeriod) => Prisma.sql`COUNT(*) FILTER (WHERE ${inPeriod})`))}) AS "perPeriod"
        FROM read m WHERE m."createdAt" IS NOT NULL
        GROUP BY 1`);
}

/** The replies that came in each period, in the order given. One query, however many periods there are. */
export async function countReplyMood(teamId: string, periods: Period[]): Promise<ReplyMood[]> {
    const rows = await labelRows(teamId, periods);
    return periods.map((_, index) => {
        const count = (group: ReplyGroup | "away") => rows
            .filter(({ label }) => (GROUP_BY_LABEL.get(label) ?? "notRead") === group)
            .reduce((sum, row) => sum + row.perPeriod[index]!, 0);
        const perGroup = (value: (group: ReplyGroup) => number) => Object.fromEntries(GROUPS.map((group) => [group, value(group)])) as Record<ReplyGroup, number>;
        const counts = perGroup(count);
        const total = GROUPS.reduce((sum, group) => sum + counts[group], 0);
        return { counts, total, away: count("away"), rates: total < RATE_MINIMUM ? null : perGroup((group) => rate(counts[group], total)!) };
    });
}

/**
 * The week shown and the seven before it, newest first. The earlier ones are whole weeks, also when the week shown is not
 * over, so the two are not equal periods. Weeks that ended before the team's first lead are left out: nobody could reply yet.
 */
export async function getReplyMood(teamId: string, { from, to }: Period, firstLeadAt: Date): Promise<ReplyMoodWeek[]> {
    const weeks = Array.from({ length: WEEKS }, (_, index) => {
        const start = new Date(from.getTime() - index * WEEK_MS);
        return { from: start, to: index === 0 ? to : new Date(start.getTime() + WEEK_MS) };
    }).filter((week) => week.to > firstLeadAt);
    if (weeks.length === 0) return [];
    const moods = await countReplyMood(teamId, weeks);
    return weeks.map((week, index) => ({ ...week, soFar: week.to.getTime() - week.from.getTime() < WEEK_MS, ...moods[index]! }));
}
