// The numbers behind the Growth Pulse, one team and one week at a time. Definitions are in docs/product/METRICS.md.
// Everything is counted in Postgres. What the numbers mean is decided in pulseRules.ts, which has no database access.
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { CLOSED_LEAD_STATUSES, CLOSED_PIPELINE_STATES } from "@/lib/crm/journeyState";
import { optedOutStatuses } from "@/lib/leadOptOut";
import { localDate } from "@/modules/inbox/localDay";
import { getMeetingGoal } from "@/modules/inbox/meetingGoalService";
import { unreadRepliesWhere } from "@/modules/inbox/needsYouService";
import { DECISION } from "@/modules/lead-check/leadCheckQuery";
import { IS_WON, contactedSql, getChannelReport, metSql, repliedLeadsSql, repliedSql, sinceCreated } from "./channelReport";
import { fourWeeksBefore, lastWeek, previousPeriod, thisWeekSoFar, type Period } from "./period";
import { actionsFor, funnelFor, headlineFor, notSeen, type PulseFacts, type Steps, type WeekNumbers } from "./pulseRules";
import { getReplyMood, type ReplyMoodWeek } from "./replyMood";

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

/** Any of the signs that this lead (l) must not be contacted: its own state, the team's list, withdrawn consent, or a person's no. */
const doNotContactSql = (teamId: string) => Prisma.sql`(
    lower(l.status) IN (${Prisma.join(optedOutStatuses())})
    OR l."pipelineState" IN ('UNSUBSCRIBED', 'BOUNCED')
    OR EXISTS (SELECT 1 FROM "SuppressionEntry" s WHERE s."teamId" = ${teamId} AND (s."leadId" = l.id OR lower(s.email) = lower(trim(l.email))))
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

/** The period's new leads that nobody has contacted up to now, and who can still be contacted. */
async function countNotContacted(teamId: string, { from, to }: Period, now: Date): Promise<number> {
    const byNow = (column: Prisma.Sql) => Prisma.sql`${column} <= ${now}`;
    const [row] = await prisma.$queryRaw<{ count: number }[]>(Prisma.sql`
        SELECT COUNT(*)::int AS count
        FROM "Lead" l
        WHERE l."teamId" = ${teamId} AND l."createdAt" >= ${from} AND l."createdAt" < ${to}
          AND NOT ${contactedSql(teamId, byNow)} AND NOT ${repliedSql(byNow)} AND NOT ${metSql(teamId, byNow)}
          -- Phone calls, and other contact a person marked by hand, are not in the Contacted number. Those leads were still reached.
          AND NOT EXISTS (SELECT 1 FROM "LeadActivity" a WHERE a."leadId" = l.id AND a.type ~ '_(CONTACTED|REPLIED)$')
          AND l.status NOT IN (${Prisma.join([...CLOSED_LEAD_STATUSES])}) AND l."pipelineState" NOT IN (${Prisma.join([...CLOSED_PIPELINE_STATES])})
          AND NOT ${doNotContactSql(teamId)}`);
    return row!.count;
}

/** What is waiting at this moment, not in the week shown. */
async function readRightNow(teamId: string, now: Date) {
    const overADay = { createdAt: { lt: new Date(now.getTime() - DAY_MS) } };
    const [repliesWaiting, whatsAppWaiting, meetingGoal] = await Promise.all([
        // AI agents save their notes as unread inbound messages; nobody is waiting for an answer to those.
        prisma.message.count({ where: { ...unreadRepliesWhere([teamId]), ...overADay, platform: { not: "INTERNAL_NOTE" } } }),
        prisma.whatsAppMessage.count({ where: { teamId, direction: "INBOUND", isRead: false, ...overADay } }),
        getMeetingGoal(teamId, now),
    ]);
    return { repliesWaiting, whatsAppWaiting, meetingGoal };
}

/** Null for a team that never had a lead: there is nothing to count yet. */
export async function getPulseFacts(teamId: string, period: Period, now: Date): Promise<(PulseFacts & { replyMood: ReplyMoodWeek[] }) | null> {
    const firstLead = await prisma.lead.findFirst({ where: { teamId }, orderBy: { createdAt: "asc" }, select: { createdAt: true } });
    if (!firstLead) return null;

    const [events, current, usual, notContacted, report, callsLogged, rightNow, replyMood] = await Promise.all([
        countEvents(teamId, period, previousPeriod(period, now)),
        countSteps(teamId, [period]),
        countSteps(teamId, fourWeeksBefore(period)),
        countNotContacted(teamId, period, now),
        getChannelReport(teamId, period, now),
        prisma.leadActivity.count({
            where: { lead: { teamId }, type: { in: ["CALL_CONTACTED", "CALL_REPLIED"] }, createdAt: { gte: period.from, lt: period.to } },
        }),
        // An older week is history: what is waiting now says nothing about it.
        period.from >= lastWeek(now).from ? readRightNow(teamId, now) : null,
        getReplyMood(teamId, period, firstLead.createdAt),
    ]);
    return {
        numbers: events.numbers,
        steps: { current, usual },
        channels: report.channels,
        notContacted,
        rightNow,
        missing: { undatedWins: events.undatedWins, callsLogged },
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
    };
}
