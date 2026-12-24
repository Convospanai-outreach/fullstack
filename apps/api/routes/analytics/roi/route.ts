import { NextResponse } from "next/server";
import { getCurrentContext } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { SENT_EMAIL_WHERE, WON_WHERE } from "@/modules/analytics/service/analyticsService";
import { localDate, localDayRange, localMonth } from "@/modules/inbox/localDay";

// The default in workers/handlers/retentionSweep.ts, which deletes older AI usage records.
const AI_USAGE_KEPT_MS = 60 * 24 * 60 * 60 * 1000;

export async function GET(req: Request) {
    const { teamId } = await getCurrentContext();
    if (!teamId) return new NextResponse("Unauthorized", { status: 401 });

    const { searchParams } = new URL(req.url);
    const rawMonths = searchParams.get("months");
    const requestedMonths = rawMonths ? Number(rawMonths) : NaN;
    const monthsBack = Number.isFinite(requestedMonths)
        ? Math.min(Math.max(Math.trunc(requestedMonths), 1), 24)
        : 6;

    try {
        // 3. Pipeline History window (last N months, default 6). Built first so the
        // history queries below can be bounded to exactly this window instead of
        // loading every lead/usage-log ever (I-04). Months are [start, end) in India time.
        const now = new Date();
        const current = localMonth(now);
        const previous = localMonth(new Date(current.start.getTime() - 1));
        const months = [current];
        while (months.length < monthsBack) months.unshift(localMonth(new Date(months[0]!.start.getTime() - 1)));

        // This month so far is compared with the same days last month, or all of it when it is shorter.
        const currentRange = { start: current.start, end: localDayRange(now).end };
        const previousRange = {
            start: previous.start,
            end: localDayRange(previous.start, Math.min(current.dayOfMonth, previous.daysInMonth) - 1).end,
        };
        // Last month is needed even when the chart shows only this one.
        const historyCutoff = new Date(Math.min(months[0]!.start.getTime(), previous.start.getTime()));

        // All-time funnel/financial figures come from count/aggregate (computed in
        // the DB) instead of loading every row and reducing in memory. The two
        // *_History queries are bounded to the requested window. campaigns.findMany
        // is left unbounded on purpose - per-team campaign counts are small and it's
        // not what I-04 flagged; its per-variant openCount/replyCount sums need the
        // rows anyway.
        const [
            campaigns,
            totalLeads,
            opportunities,
            wins,
            revenueAgg,
            spendAgg,
            historyLeads,
            historyUsage,
            undatedWins,
        ] = await Promise.all([
            prisma.campaign.findMany({
                where: { teamId },
                include: {
                    variants: true,
                    _count: {
                        select: {
                            leadList: true,
                            emails: { where: SENT_EMAIL_WHERE }
                        }
                    }
                }
            }),
            prisma.lead.count({ where: { teamId } }),
            prisma.lead.count({ where: { teamId, status: { in: ['INTERESTED', 'MEETING_BOOKED', 'NEGOTIATION'] } } }),
            prisma.lead.count({ where: { teamId, ...WON_WHERE } }),
            prisma.lead.aggregate({ where: { teamId, ...WON_WHERE }, _sum: { value: true } }),
            prisma.lLMUsageLog.aggregate({ where: { teamId }, _sum: { cost: true }, _min: { createdAt: true } }),
            // Dated by wonAt only: updatedAt moves whenever an old deal is edited.
            prisma.lead.findMany({
                where: { teamId, AND: [WON_WHERE, { wonAt: { gte: historyCutoff } }] },
                select: { value: true, wonAt: true },
            }),
            prisma.lLMUsageLog.findMany({
                where: { teamId, createdAt: { gte: historyCutoff } },
                select: { cost: true, createdAt: true },
            }),
            prisma.lead.count({ where: { teamId, ...WON_WHERE, wonAt: null } }),
        ]);

        // 1. Calculate Funnel Metrics
        const totalSent = campaigns.reduce((acc, c) => acc + c._count.emails, 0); // Assuming 1 email per lead per campaign roughly

        // AI usage cost, from recorded LLM usage. The field is still called `spend`.
        const marketingSpend = spendAgg._sum.cost || 0;

        // Revenue Calculation (Closed Won)
        const revenue = revenueAgg._sum.value || 0;

        // ROI
        const profit = revenue - marketingSpend;
        const roi = marketingSpend > 0 ? (profit / marketingSpend) * 100 : 0;

        // 2. Campaign Comparison Data
        const campaignPerformance = campaigns.map(c => {
            const sent = c._count.emails;
            const openRate = sent > 0 ? (c.variants.reduce((acc, v) => acc + v.openCount, 0) / sent) * 100 : 0;
            const replyRate = sent > 0 ? (c.variants.reduce((acc, v) => acc + v.replyCount, 0) / sent) * 100 : 0;

            return {
                id: c.id,
                name: c.name,
                sent,
                openRate,
                replyRate,
                status: c.status
            };
        });

        // 3. Pipeline History. historyLeads is already filtered to won leads with a date.
        const totalsFor = ({ start, end }: { start: Date; end: Date }) => ({
            dealValue: historyLeads.reduce((acc, l) => (l.wonAt && l.wonAt >= start && l.wonAt < end ? acc + (l.value || 0) : acc), 0),
            aiCost: historyUsage.reduce((acc, u) => (u.createdAt >= start && u.createdAt < end ? acc + (u.cost || 0) : acc), 0),
        });
        const day = (date: Date) => localDate(date).toISOString().slice(0, 10);
        const comparisonFor = (range: { start: Date; end: Date }) => ({
            from: day(range.start),
            to: day(new Date(range.end.getTime() - 1)),
            ...totalsFor(range),
        });

        // On the 30th and 31st, the first records of last month can already be deleted, so its total would be too low.
        const oldestUsage = spendAgg._min.createdAt;
        const previousAiCostIncomplete = oldestUsage !== null && oldestUsage > previousRange.start
            && previousRange.start.getTime() < now.getTime() - AI_USAGE_KEPT_MS;
        const previousPeriod = comparisonFor(previousRange);

        const pipelineHistory = months.map((m) => {
            const { dealValue, aiCost } = totalsFor(m);
            return { date: day(m.start).slice(0, 7), revenue: dealValue, spend: aiCost };
        });

        return NextResponse.json({
            funnel: {
                totalLeads,
                totalSent,
                opportunities,
                wins,
                conversionRate: totalLeads > 0 ? (wins / totalLeads) * 100 : 0
            },
            financials: {
                spend: marketingSpend,
                revenue,
                roi,
                profit
            },
            campaigns: campaignPerformance,
            history: pipelineHistory,
            comparison: {
                current: comparisonFor(currentRange),
                previous: previousAiCostIncomplete ? { ...previousPeriod, aiCost: null } : previousPeriod
            },
            undatedWins,
            aiCostSince: oldestUsage && day(oldestUsage)
        });

    } catch (error) {
        console.error("[Analytics API] Error:", error);
        return new NextResponse("Internal Server Error", { status: 500 });
    }
}
