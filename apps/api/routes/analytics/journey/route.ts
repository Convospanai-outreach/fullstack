import { NextRequest, NextResponse } from "next/server";
import { getCurrentContext } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { authorizeRole, TeamRole } from "@/lib/permissions";
import { internalErrorMessage } from "@/lib/internalError";

export async function GET(_req: NextRequest) {
    try {
        const { userId, teamId } = await getCurrentContext();
        if (!userId || !teamId) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        await authorizeRole(userId, teamId, TeamRole.VIEWER);

        // Stage counts come from the database; only leads that can contribute to a duration are loaded
        // (a lead with neither a state change nor a hot time adds nothing to any average below).
        const [stageGroups, leads, totalQueue, claimedQueue, completedQueue, claimedItems] = await Promise.all([
            prisma.lead.groupBy({ by: ["pipelineState"], where: { teamId }, _count: { _all: true } }),
            prisma.lead.findMany({
                where: { teamId, OR: [{ pipelineStateChangedAt: { not: null } }, { hotAt: { not: null } }] },
                select: { pipelineState: true, createdAt: true, pipelineStateChangedAt: true, hotAt: true },
            }),
            prisma.meetingCoordinationQueue.count({ where: { lead: { teamId } } }),
            prisma.meetingCoordinationQueue.count({ where: { lead: { teamId }, assignedUserId: { not: null } } }),
            prisma.meetingCoordinationQueue.count({ where: { lead: { teamId }, status: "COMPLETED" } }),
            prisma.meetingCoordinationQueue.findMany({
                where: { lead: { teamId }, assignedUserId: { not: null } },
                select: { createdAt: true, updatedAt: true },
            }),
        ]);

        // --- Calculate Funnel Stage Counts ---
        const stageCount = (state: string) => stageGroups.reduce((sum, g) => sum + ((g.pipelineState || "COLD") === state ? g._count._all : 0), 0);
        const coldCount = stageCount("COLD");
        const warmCount = stageCount("WARM");
        const hotCount = stageCount("HOT");
        const coordinatingCount = stageCount("COORDINATING");
        const confirmedCount = stageCount("MEETING_CONFIRMED");
        const completedCount = stageCount("COMPLETED");
        const totalLeads = stageGroups.reduce((sum, g) => sum + g._count._all, 0);

        // --- Calculate Conversion Rates (Funnel Steps) ---
        // To build a true cumulative funnel, we check progression.
        // Anyone WARM or higher had to go WARM.
        const reachedWarm = totalLeads - coldCount;
        const reachedHot = reachedWarm - warmCount;
        const reachedCoordinating = reachedHot - hotCount;
        const reachedConfirmed = reachedCoordinating - coordinatingCount;
        const reachedCompleted = reachedConfirmed - confirmedCount;

        const conversionRates = {
            coldToWarm: totalLeads > 0 ? (reachedWarm / totalLeads) * 100 : 0,
            warmToHot: reachedWarm > 0 ? (reachedHot / reachedWarm) * 100 : 0,
            hotToCoordinating: reachedHot > 0 ? (reachedCoordinating / reachedHot) * 100 : 0,
            coordinatingToConfirmed: reachedCoordinating > 0 ? (reachedConfirmed / reachedCoordinating) * 100 : 0,
            confirmedToCompleted: reachedConfirmed > 0 ? (reachedCompleted / reachedConfirmed) * 100 : 0,
        };

        // --- Calculate Average Durations (in Days) ---
        let coldDurationsTotal = 0;
        let coldDurationsCount = 0;
        let warmDurationsTotal = 0;
        let warmDurationsCount = 0;
        let hotDurationsTotal = 0;
        let hotDurationsCount = 0;

        for (const l of leads) {
            const created = new Date(l.createdAt).getTime();
            const stateChanged = l.pipelineStateChangedAt ? new Date(l.pipelineStateChangedAt).getTime() : null;
            const hotTime = l.hotAt ? new Date(l.hotAt).getTime() : null;

            // COLD duration (Created -> first state change)
            if (stateChanged) {
                const diffDays = (stateChanged - created) / (1000 * 60 * 60 * 24);
                coldDurationsTotal += Math.max(0, diffDays);
                coldDurationsCount++;
            }

            // WARM duration (Warm start -> Hot start)
            if (l.pipelineState === "WARM" && stateChanged) {
                // Still in WARM, measure time till now
                const diffDays = (Date.now() - stateChanged) / (1000 * 60 * 60 * 24);
                warmDurationsTotal += Math.max(0, diffDays);
                warmDurationsCount++;
            } else if (stateChanged && hotTime && hotTime > stateChanged) {
                // Moved from WARM to HOT
                const diffDays = (hotTime - stateChanged) / (1000 * 60 * 60 * 24);
                warmDurationsTotal += Math.max(0, diffDays);
                warmDurationsCount++;
            }

            // HOT duration (Hot start -> Coordinating start)
            if (hotTime) {
                if (stateChanged && stateChanged > hotTime && l.pipelineState !== "HOT") {
                    // Went from HOT to coordinating/completed
                    const diffDays = (stateChanged - hotTime) / (1000 * 60 * 60 * 24);
                    hotDurationsTotal += Math.max(0, diffDays);
                    hotDurationsCount++;
                } else if (l.pipelineState === "HOT") {
                    const diffDays = (Date.now() - hotTime) / (1000 * 60 * 60 * 24);
                    hotDurationsTotal += Math.max(0, diffDays);
                    hotDurationsCount++;
                }
            }
        }

        // --- Caller Handover Analytics ---
        // Average claim time (queue item created to updated once claimed or completed).
        let totalClaimTimeMinutes = 0;
        let claimTimeCount = 0;
        for (const q of claimedItems) {
            const diffMin = (new Date(q.updatedAt).getTime() - new Date(q.createdAt).getTime()) / (1000 * 60);
            totalClaimTimeMinutes += Math.max(0, diffMin);
            claimTimeCount++;
        }

        return NextResponse.json({
            stages: {
                cold: coldCount,
                warm: warmCount,
                hot: hotCount,
                coordinating: coordinatingCount,
                confirmed: confirmedCount,
                completed: completedCount,
                total: totalLeads
            },
            funnelProgress: {
                reachedWarm,
                reachedHot,
                reachedCoordinating,
                reachedConfirmed,
                reachedCompleted
            },
            conversionRates,
            // null means nothing has been measured yet; the page shows a dash.
            durations: {
                avgDaysCold: coldDurationsCount ? parseFloat((coldDurationsTotal / coldDurationsCount).toFixed(1)) : null,
                avgDaysWarm: warmDurationsCount ? parseFloat((warmDurationsTotal / warmDurationsCount).toFixed(1)) : null,
                avgDaysHot: hotDurationsCount ? parseFloat((hotDurationsTotal / hotDurationsCount).toFixed(1)) : null,
            },
            callerPerformance: {
                totalAssignedQueue: totalQueue,
                claimedTasksCount: claimedQueue,
                completedTasksCount: completedQueue,
                bookingRate: claimedQueue > 0 ? parseFloat((completedQueue / claimedQueue * 100).toFixed(1)) : null,
                avgClaimTimeMinutes: claimTimeCount ? Math.round(totalClaimTimeMinutes / claimTimeCount) : null,
            }
        });

    } catch (error: any) {
        console.error("[Lead Journey Analytics API] GET error:", error);
        return NextResponse.json({ error: internalErrorMessage(error) }, { status: 500 });
    }
}
