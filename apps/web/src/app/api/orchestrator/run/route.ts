import { NextResponse } from "next/server";
import { getCurrentContext } from "@/lib/auth";
import { checkTeamPermission, TeamRole } from "@/lib/permissions";
import { checkCampaignStartApproval } from "@/lib/governance/campaignStartApproval";
import { hasSendingChannel, NO_SENDING_CHANNEL_BODY } from "@/lib/campaigns/sendingChannel";
import { JobQueue } from "@/lib/queue";
import { internalErrorMessage } from "@/lib/internalError";

export async function POST(request: Request) {
    try {
        const { prisma } = await import("@/lib/db");
        const { userId, teamId } = await getCurrentContext();
        if (!userId || !teamId) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }
        // Same bar as the other campaign start routes: a VIEWER can't start outreach.
        if (!(await checkTeamPermission(userId, teamId, TeamRole.MEMBER))) {
            return NextResponse.json({ error: "Insufficient permissions" }, { status: 403 });
        }

        const body = await request.json().catch(() => ({}));
        const campaignId = body.campaignId || body.id;

        if (!campaignId) {
            return NextResponse.json({ error: "campaignId is required" }, { status: 400 });
        }

        const processAt = body.startDate ? new Date(body.startDate) : null;
        if (processAt && Number.isNaN(processAt.getTime())) {
            return NextResponse.json({ error: "startDate is not a date" }, { status: 400 });
        }

        // 1. Verify and activate campaign
        const campaign = await prisma.campaign.findFirst({
            where: { id: campaignId, teamId },
        });

        if (!campaign) {
            return NextResponse.json({ error: "Campaign not found" }, { status: 404 });
        }

        if (!(await hasSendingChannel(teamId))) {
            return NextResponse.json(NO_SENDING_CHANNEL_BODY, { status: 409 });
        }

        const gate = await checkCampaignStartApproval({ teamId, userId, campaignId });
        if (!gate.allowed) {
            return NextResponse.json(gate.body, { status: gate.status });
        }

        // 2. The API worker writes, checks and sends the emails, now or on the chosen day
        await JobQueue.enqueue("campaign_execution", { campaignId, teamId, userId }, { teamId, priority: 1, ...(processAt ? { processAt } : {}) });
        const status = processAt ? "scheduled" : "active";
        // Queued means started. The worker marks the campaign active too, so a status not saved here is no failed start.
        await prisma.campaign.update({
            where: { id: campaignId },
            data: { status, ...(processAt ? { scheduledStart: processAt } : {}) },
        }).catch((error) => console.error("Campaign status not saved after its start was queued:", campaignId, error));

        return NextResponse.json({
            success: true,
            status,
            campaignId,
        });
    } catch (error: any) {
        console.error("POST /api/orchestrator/run error:", error);
        return NextResponse.json({ error: internalErrorMessage(error, "Internal Server Error") }, { status: 500 });
    }
}
