// The numbers behind the Growth Pulse, one team and one week at a time. Definitions are in docs/product/METRICS.md.
// Everything is counted in Postgres. What the numbers mean is decided in pulseRules.ts, which has no database access.
import { Prisma } from "@prisma/client";
import { hasSendingChannel } from "@/lib/campaigns/sendingChannel";
import { prisma } from "@/lib/db";
import { localDate } from "@/modules/inbox/localDay";
import { getMeetingGoal } from "@/modules/inbox/meetingGoalService";
import { unreadRepliesWhere } from "@/modules/inbox/needsYouService";
import { readSpendEntries, spendLines } from "./adSpendReport";
import { IS_OPEN, IS_WON, contactedSql, doNotContactSql, getChannelReport, metSql, repliedLeadsSql, repliedSql, sinceCreated } from "./channelReport";
import { getClosedBefore, getDeals } from "./deals";
import { WEEK_MS, fourWeeksBefore, lastWeek, previousPeriod, thisWeekSoFar, type Period } from "./period";
import { getProductSales } from "./productReport";
import { actionsFor, funnelFor, headlineFor, notSeen, type PulseFacts, type Steps, type WeekNumbers } from "./pulseRules";
import { getReplyMood } from "./replyMood";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Events dated in either period, whoever the lead is, plus the team's wins with no date. */
async function countEvents(teamId: string, current: Period, previous: Period) {
    const counts = ({ from, to }: Period) => {
        const inPeriod = (column: Prisma.Sql) => Prisma.sql`${column} >= ${from} AND ${column} < ${to}`;
        return Prisma.sql`json_build_object(
            'leads', COUNT(*) FILTER (WHERE ${inPeriod(Prisma.sql`l."createdAt"`)}),
            'replies', (SELECT COUNT(*) FROM (${repliedLeadsSql(teamId, inPeriod)}) replied),
            'won', COUNT(*) FILTER (WHERE ${IS_WON} AND ${inPeriod(Prisma.sql`l."wonAt"`)}))`;
    };
    const booked = ({ from, to }: Period) => prisma.meeting.count({ where: { teamId, createdAt: { gte: from, lt: to } } });
    type Row = Record<"current" | "previous", Omit<WeekNumbers, "meetings">> & { undatedWins: number };
    const [[row], meetings, meetingsBefore] = await Promise.all([
        prisma.$queryRaw<Row[]>(Prisma.sql`
            SELECT ${counts(current)} AS current, ${counts(previous)} AS previous,
                   COUNT(*) FILTER (WHERE ${IS_WON} AND l."wonAt" IS NULL)::int AS "undatedWins"
            FROM "Lead" l WHERE l."teamId" = ${teamId}`),
        booked(current),
        booked(previous),
    ]);
    return {
        numbers: { current: { ...row!.current, meetings }, previous: { ...row!.previous, meetings: meetingsBefore } },
        undatedWins: row!.undatedWins,
    };
}

/**
 * How far the new leads of these periods got before their own period ended, added together. A lead that reached a later
 * step counts for the earlier ones too: it can write to us, or book, with no contact recorded.
 */
async function countSteps(teamId: string, periods: Period[]): Promise<Steps> {
    const newLeads = periods.map(({ from, to }) => {
        const inTime = sinceCreated(to);
        return Prisma.sql`
            SELECT ${contactedSql(teamId, inTime)} AS contacted,
                   ${repliedSql(inTime)} AS replied,
                   ${metSql(teamId, inTime)} AS met,
                   (l."wonAt" IS NOT NULL AND ${IS_WON} AND ${inTime(Prisma.sql`l."wonAt"`)}) AS won
            FROM "Lead" l
            WHERE l."teamId" = ${teamId} AND l."createdAt" >= ${from} AND l."createdAt" < ${to}`;
    });
    const [steps] = await prisma.$queryRaw<Steps[]>(Prisma.sql`
        SELECT COUNT(*)::int AS leads,
               COUNT(*) FILTER (WHERE contacted OR replied OR met OR won)::int AS contacted,
               COUNT(*) FILTER (WHERE replied OR met OR won)::int AS replied,
               COUNT(*) FILTER (WHERE met OR won)::int AS meetings,
               COUNT(*) FILTER (WHERE won)::int AS won
        FROM (${Prisma.join(newLeads, " UNION ALL ")}) new_leads`);
    return steps!;
}

/** The period's new leads that nobody has contacted up to now, and who can still be contacted. */
async function countNotContacted(teamId: string, { from, to }: Period, now: Date, only = Prisma.empty): Promise<number> {
    const byNow = (column: Prisma.Sql) => Prisma.sql`${column} <= ${now}`;
    const [row] = await prisma.$queryRaw<{ count: number }[]>(Prisma.sql`
        SELECT COUNT(*)::int AS count
        FROM "Lead" l
        WHERE l."teamId" = ${teamId} AND l."createdAt" >= ${from} AND l."createdAt" < ${to}
          AND NOT ${contactedSql(teamId, byNow)} AND NOT ${repliedSql(byNow)} AND NOT ${metSql(teamId, byNow)}
          -- Phone calls, and other contact a person marked by hand, are not in the Contacted number. Those leads were still reached.
          AND NOT EXISTS (SELECT 1 FROM "LeadActivity" a WHERE a."leadId" = l.id AND a.type ~ '_(CONTACTED|REPLIED)$')
          AND ${IS_OPEN} ${only}
          AND NOT ${doNotContactSql(teamId)}`);
    return row!.count;
}

/**
 * No mailbox, and no lead of any age contacted since four weeks before the period. A team that reaches people another way, such
 * as LinkedIn, WhatsApp or the phone, can go on without one.
 */
async function needsMailboxNow(teamId: string, { from }: Period, now: Date): Promise<boolean> {
    if (await hasSendingChannel(teamId)) return false;
    const recent = (column: Prisma.Sql) => Prisma.sql`${column} >= ${new Date(from.getTime() - 4 * WEEK_MS)} AND ${column} <= ${now}`;
    const [row] = await prisma.$queryRaw<{ reached: boolean }[]>(Prisma.sql`
        SELECT EXISTS (
            SELECT 1 FROM "Lead" l
            WHERE l."teamId" = ${teamId} AND (${contactedSql(teamId, recent)} OR EXISTS (
                SELECT 1 FROM "LeadActivity" a
                WHERE a."leadId" = l.id AND a.type ~ '_(CONTACTED|REPLIED)$' AND ${recent(Prisma.sql`a."createdAt"`)}))
        ) AS reached`);
    return !row!.reached;
}

/** What is waiting at this moment, not in the week shown. */
async function readRightNow(teamId: string, period: Period, now: Date) {
    const overADay = { createdAt: { lt: new Date(now.getTime() - DAY_MS) } };
    const [repliesWaiting, whatsAppWaiting, olderNotContacted, needsMailbox, meetingGoal] = await Promise.all([
        // AI agents save their notes as unread inbound messages; nobody is waiting for an answer to those.
        prisma.message.count({ where: { ...unreadRepliesWhere([teamId]), ...overADay, platform: { not: "INTERNAL_NOTE" } } }),
        prisma.whatsAppMessage.count({ where: { teamId, direction: "INBOUND", isRead: false, ...overADay } }),
        // Cold ones only: that is the list the action opens, and the others can be stalled deals already.
        countNotContacted(teamId, { from: new Date(0), to: period.from }, now, Prisma.sql`AND l."pipelineState" = 'COLD'`),
        needsMailboxNow(teamId, period, now),
        getMeetingGoal(teamId, now),
    ]);
    return { repliesWaiting, whatsAppWaiting, olderNotContacted, needsMailbox, meetingGoal };
}

/** Null for a team that never had a lead: there is nothing to count yet. */
export async function getPulseFacts(teamId: string, period: Period, now: Date): Promise<PulseFacts | null> {
    const firstLead = await prisma.lead.findFirst({ where: { teamId }, orderBy: { createdAt: "asc" }, select: { createdAt: true } });
    if (!firstLead) return null;

    const before = previousPeriod(period, now);
    const [events, current, usual, notContacted, report, callsLogged, rightNow, replyMood, deals, closedBefore, { hasSpend, entries }, sales] = await Promise.all([
        countEvents(teamId, period, before),
        countSteps(teamId, [period]),
        countSteps(teamId, fourWeeksBefore(period)),
        countNotContacted(teamId, period, now),
        getChannelReport(teamId, period, now),
        prisma.leadActivity.count({
            where: { lead: { teamId }, type: { in: ["CALL_CONTACTED", "CALL_REPLIED"] }, createdAt: { gte: period.from, lt: period.to } },
        }),
        // An older week is history: what is waiting now says nothing about it.
        period.from >= lastWeek(now).from ? readRightNow(teamId, period, now) : null,
        getReplyMood(teamId, period, firstLead.createdAt),
        getDeals(teamId, period, firstLead.createdAt, now),
        getClosedBefore(teamId, period, firstLead.createdAt, now),
        readSpendEntries(teamId, period, before),
        // The four weeks that end with this one: a week seldom has enough orders.
        getProductSales(teamId, { from: new Date(period.from.getTime() - 3 * WEEK_MS), to: period.to }, now),
    ]);
    return {
        period,
        numbers: events.numbers,
        steps: { current, usual },
        channels: report.channels,
        notContacted,
        rightNow,
        missing: { undatedWins: events.undatedWins, callsLogged },
        spend: { hasSpend, lines: spendLines(entries, report.channels, period, before) },
        sales,
        deals,
        closedBefore,
        replyMood,
    };
}

/** The whole pulse for one week: the numbers, and what the rules say about them. */
export async function getGrowthPulse(teamId: string, period: Period, now: Date) {
    const facts = await getPulseFacts(teamId, period, now);
    /** The week's Monday in India, as a date. `from` is still Sunday in UTC. */
    const monday = ({ from }: Period) => localDate(from).toISOString().slice(0, 10);
    const weekStart = monday(period);
    const thisWeekStart = monday(thisWeekSoFar(now));
    const week = {
        weekStart,
        /** The latest week there is, so a page left open over a Monday can reach it. */
        thisWeekStart,
        soFar: weekStart === thisWeekStart,
        period,
        previousPeriod: previousPeriod(period, now),
    };
    if (!facts) return { ...week, isNewTeam: true as const };
    return {
        ...week,
        isNewTeam: false as const,
        headline: headlineFor(facts.numbers),
        numbers: facts.numbers,
        funnel: funnelFor(facts.steps),
        channels: facts.channels,
        actions: actionsFor(facts),
        notSeen: notSeen(facts),
        replyMood: facts.replyMood,
        deals: facts.deals,
    };
}
