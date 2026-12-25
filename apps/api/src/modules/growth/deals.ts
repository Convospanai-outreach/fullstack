// Won, lost and stalled deals for the Growth Pulse, counted in Postgres in two queries. A deal is a lead that became Hot, has
// a meeting or was won (dealSql): a cold lead who says no is not a lost deal. Definitions are in docs/product/METRICS.md.
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { localDayRange } from "@/modules/inbox/localDay";
import { LOST_REASONS, lostReasonLabel, type LostReason } from "../../../../../packages/db/leadStage";
import { IS_LOST, IS_OPEN, IS_WON, contactedSql, dealSql, doNotContactSql, repliedSql } from "./channelReport";
import { WEEK_MS, lastWeek, previousPeriod, type Period } from "./period";
import { rate } from "./rate";

const DAY_MS = 24 * 60 * 60 * 1000;
/** One week seldom has enough closed deals for a rate. */
const CLOSED_WEEKS = 13;
const MEDIAN_MINIMUM = 5;
const STALLED_DAYS = 14;
const LISTED = 5;

export type ClosedDeals = Period & {
    won: number;
    lost: number;
    /** Percent won of the deals won or lost, or null when there are too few for a rate. */
    winRate: number | null;
    /** Most deals first, "Not given" last. Reasons nobody gave are not in the list. */
    reasons: Array<{ key: LostReason | "NOT_GIVEN"; label: string; count: number }>;
    /** From the lead's creation to the win, or null under five wins. */
    medianDaysToWin: number | null;
    /** All of the team's deals marked won or lost with no date. They are in no other number here. */
    undated: { won: number; lost: number };
};
export type StalledDeals = {
    count: number;
    /** Lead.value added up. People type it in and it has no currency. */
    value: number;
    withoutValue: number;
    /** The ones longest in their stage. */
    longest: Array<{ id: string; name: string; days: number; value: number | null }>;
};
/** `closed` is null when the weeks are from before the team's first lead, `stalled` when the week shown is an older one. */
export type Deals = { closed: ClosedDeals | null; stalled: StalledDeals | null };

/** The equal length of time before `closed`, and the new leads of both. Only the win rate rule uses it. */
export type ClosedBefore = Period & { won: number; lost: number; leads: { current: number; previous: number } };

type ClosedRow = { won: number; lost: number; undatedWon: number; undatedLost: number; medianDays: number | null; reasons: Array<{ reason: string | null; count: number }> | null };

function reasonsFrom(rows: ClosedRow["reasons"]): ClosedDeals["reasons"] {
    const given = LOST_REASONS
        .map(({ code, label }) => ({ key: code, label, count: rows?.find(({ reason }) => reason === code)?.count ?? 0 }))
        .filter(({ count }) => count > 0)
        .sort((a, b) => b.count - a.count);
    const notGiven = (rows ?? []).filter(({ reason }) => !lostReasonLabel(reason)).reduce((sum, { count }) => sum + count, 0);
    return notGiven === 0 ? given : [...given, { key: "NOT_GIVEN", label: "Not given", count: notGiven }];
}

/** The team's closed deals, each dated by the day it closed. */
const closedSql = (teamId: string) => Prisma.sql`
            SELECT ${IS_WON} AS won, CASE WHEN ${IS_WON} THEN l."wonAt" ELSE l."lostAt" END AS closed_at, l."createdAt", l."lostReason" AS reason
            FROM "Lead" l
            WHERE l."teamId" = ${teamId} AND (${IS_WON} OR ${IS_LOST}) AND ${dealSql(teamId)}`;

async function readClosed(teamId: string, { from, to }: Period): Promise<ClosedDeals> {
    const [row] = await prisma.$queryRaw<ClosedRow[]>(Prisma.sql`
        WITH closed AS MATERIALIZED (${closedSql(teamId)}
        ), dated AS (
            SELECT * FROM closed WHERE closed_at >= ${from} AND closed_at < ${to}
        )
        SELECT (SELECT COUNT(*)::int FROM dated WHERE won) AS won,
               (SELECT COUNT(*)::int FROM dated WHERE NOT won) AS lost,
               (SELECT COUNT(*)::int FROM closed WHERE won AND closed_at IS NULL) AS "undatedWon",
               (SELECT COUNT(*)::int FROM closed WHERE NOT won AND closed_at IS NULL) AS "undatedLost",
               -- A lead added as won gets its win date a moment before its own.
               (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY GREATEST(EXTRACT(EPOCH FROM closed_at - "createdAt"), 0)::float8 / 86400) FROM dated WHERE won) AS "medianDays",
               (SELECT json_agg(r) FROM (SELECT reason, COUNT(*)::int AS count FROM dated WHERE NOT won GROUP BY reason) r) AS reasons`);
    const { won, lost, undatedWon, undatedLost, medianDays, reasons } = row!;
    return {
        from, to, won, lost,
        winRate: rate(won, won + lost),
        reasons: reasonsFrom(reasons),
        medianDaysToWin: medianDays === null || won < MEDIAN_MINIMUM ? null : Math.round(medianDays * 10) / 10,
        undated: { won: undatedWon, lost: undatedLost },
    };
}

type StalledRow = { count: number; value: number; withoutValue: number; id: string; fullName: string | null; company: string | null; email: string | null; dealValue: number | null; since: Date };

/** Open deals that have been in their stage for 14 days, with no contact in that time and no meeting ahead. */
async function readStalled(teamId: string, now: Date): Promise<StalledDeals> {
    const start = new Date(now.getTime() - STALLED_DAYS * DAY_MS);
    const sinceThen = (column: Prisma.Sql) => Prisma.sql`${column} >= ${start}`;
    const since = Prisma.sql`COALESCE(l."pipelineStateChangedAt", l."createdAt")`;
    const rows = await prisma.$queryRaw<StalledRow[]>(Prisma.sql`
        SELECT COUNT(*) OVER ()::int AS count,
               COALESCE(SUM(l.value) FILTER (WHERE l.value > 0) OVER (), 0)::float8 AS value,
               COUNT(*) FILTER (WHERE COALESCE(l.value, 0) <= 0) OVER ()::int AS "withoutValue",
               l.id, l."fullName", l.company, l.email, l.value AS "dealValue", ${since} AS since
        FROM "Lead" l
        WHERE l."teamId" = ${teamId} AND ${IS_OPEN} AND ${since} <= ${start} AND ${dealSql(teamId)}
          -- One NOT around all of them: as a NOT EXISTS of its own, Postgres may read a whole table again for every lead.
          AND NOT (
              ${contactedSql(teamId, sinceThen)} OR ${repliedSql(sinceThen)}
              -- Phone calls, and other contact a person marked by hand.
              OR EXISTS (SELECT 1 FROM "LeadActivity" a WHERE a."leadId" = l.id AND a.type ~ '_(CONTACTED|REPLIED)$' AND ${sinceThen(Prisma.sql`a."createdAt"`)})
              -- Held in these days, still to come, or written down in them.
              OR EXISTS (
                  SELECT 1 FROM "Meeting" m WHERE m."leadId" = l.id AND m."teamId" = ${teamId}
                  AND (${sinceThen(Prisma.sql`m."startTime"`)} OR ${sinceThen(Prisma.sql`m."createdAt"`)})))
          AND NOT ${doNotContactSql(teamId)}
        ORDER BY since, l.id
        LIMIT ${LISTED}`);
    return {
        count: rows[0]?.count ?? 0,
        value: rows[0]?.value ?? 0,
        withoutValue: rows[0]?.withoutValue ?? 0,
        longest: rows.map(({ id, fullName, company, email, dealValue, since: from }) => ({
            id,
            name: [fullName, company].map((part) => part?.trim()).filter(Boolean).join(", ") || email?.trim() || "Unnamed lead",
            days: Math.floor((now.getTime() - from.getTime()) / DAY_MS),
            value: dealValue && dealValue > 0 ? dealValue : null,
        })),
    };
}

const closedWeeksFrom = (period: Period) => new Date(period.from.getTime() - (CLOSED_WEEKS - 1) * WEEK_MS);

/** Null unless the team's first lead is from before these weeks: with a half-empty span, new leads would look up. */
export async function getClosedBefore(teamId: string, period: Period, firstLeadAt: Date, now: Date): Promise<ClosedBefore | null> {
    const current = { from: closedWeeksFrom(period), to: period.to };
    const { from, to } = previousPeriod(current, now);
    if (firstLeadAt >= from) return null;
    const [row] = await prisma.$queryRaw<Array<{ won: number; lost: number; leads: number; leadsBefore: number }>>(Prisma.sql`
        SELECT COUNT(*) FILTER (WHERE won)::int AS won,
               COUNT(*) FILTER (WHERE NOT won)::int AS lost,
               (SELECT COUNT(*)::int FROM "Lead" l WHERE l."teamId" = ${teamId} AND l."createdAt" >= ${current.from} AND l."createdAt" < ${current.to}) AS leads,
               (SELECT COUNT(*)::int FROM "Lead" l WHERE l."teamId" = ${teamId} AND l."createdAt" >= ${from} AND l."createdAt" < ${to}) AS "leadsBefore"
        FROM (${closedSql(teamId)}) closed WHERE closed_at >= ${from} AND closed_at < ${to}`);
    const { won, lost, leads, leadsBefore } = row!;
    return { from, to, won, lost, leads: { current: leads, previous: leadsBefore } };
}

/** Deals closed in the 13 weeks that end with this one, never before the day of the first lead, and what is stalled at this moment. */
export async function getDeals(teamId: string, period: Period, firstLeadAt: Date, now: Date): Promise<Deals> {
    const from = new Date(Math.max(closedWeeksFrom(period).getTime(), localDayRange(firstLeadAt).start.getTime()));
    const [closed, stalled] = await Promise.all([
        from < period.to ? readClosed(teamId, { from, to: period.to }) : null,
        // An older week is history: what is stalled now says nothing about it.
        period.from >= lastWeek(now).from ? readStalled(teamId, now) : null,
    ]);
    return { closed, stalled };
}
