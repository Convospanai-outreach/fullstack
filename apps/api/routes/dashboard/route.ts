import { NextResponse } from "next/server";
import { getCurrentContext } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { WON_WHERE } from "@/modules/analytics/service/analyticsService";

export async function GET() {
    const { userId, teamId } = await getCurrentContext();

    if (!userId || !teamId) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    try {
        const [
            newLeadsCount,
            qualifiedCount,
            meetingsCount,
            campaigns,
            activities
        ] = await Promise.all([
            prisma.lead.count({ where: { teamId, status: "NEW" } }),
            prisma.lead.count({ where: { teamId, status: { in: ["QUALIFIED", "INTERESTED"] } } }),
            prisma.meeting.count({ where: { teamId } }),
            prisma.campaign.findMany({
                where: { teamId },
                take: 5,
                orderBy: { createdAt: "desc" },
                include: {
                    _count: {
                        select: { leadList: true }
                    }
                }
            }),
            prisma.auditLog.findMany({
                where: { orgId: teamId },
                take: 10,
                orderBy: { createdAt: "desc" },
                include: { user: { select: { name: true } } }
            })
        ]);

        const stats = [
            { id: "s1", title: "New Leads", value: newLeadsCount.toString(), change: 0, icon: "🔍" },
            { id: "s2", title: "Qualified", value: qualifiedCount.toString(), change: 0, icon: "✅" },
            { id: "s3", title: "Meetings", value: meetingsCount.toString(), change: 0, icon: "📅" },
        ];

        // Revenue series (last 30 days) based on closed-won leads. Bound the load
        // to the window the series actually reads instead of every closed-won lead
        // ever (I-04). A lead contributes via `wonAt || updatedAt`, so match on
        // either; the cutoff is 32 days (wider than the 30-day window) so the
        // pre-existing local-vs-UTC day-key skew can't clip an edge row.
        const revenueCutoff = new Date();
        revenueCutoff.setDate(revenueCutoff.getDate() - 32);
        const leads = await prisma.lead.findMany({
            where: {
                teamId,
                AND: [
                    WON_WHERE,
                    { OR: [{ wonAt: { gte: revenueCutoff } }, { wonAt: null, updatedAt: { gte: revenueCutoff } }] },
                ],
            },
            select: { value: true, wonAt: true, updatedAt: true }
        });

        const today = new Date();
        const revenueSeries = Array.from({ length: 30 }).map((_, i) => {
            const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (29 - i));
            const dayKey = day.toISOString().slice(0, 10);
            const total = leads.reduce((acc, lead) => {
                const date = lead.wonAt || lead.updatedAt;
                if (!date) return acc;
                const leadKey = new Date(date).toISOString().slice(0, 10);
                if (leadKey === dayKey) {
                    return acc + (lead.value || 0);
                }
                return acc;
            }, 0);

            return {
                day: dayKey,
                value: Math.round(total)
            };
        });

        const mappedCampaigns = campaigns.map((c) => ({
            id: c.id,
            name: c.name,
            audience: c.audience || "Unspecified",
            leads: c._count.leadList,
            status: c.status,
        }));

        const mappedActivities = activities.map((a) => ({
            agent: a.user?.name || "System",
            action: a.action,
            time: new Date(a.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        }));

        return NextResponse.json({
            stats,
            revenueSeries,
            campaigns: mappedCampaigns,
            activities: mappedActivities,
        });

    } catch (error) {
        console.error("Dashboard API Error:", error);
        return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
    }
}
