import { NextResponse } from "next/server";
import { getCurrentContext } from "@/lib/auth";
import { checkTeamPermission, TeamRole } from "@/lib/permissions";
import { hasSendingChannel, NO_SENDING_CHANNEL_BODY } from "@/lib/campaigns/sendingChannel";
import { checkCampaignStartApproval } from "@/lib/governance/campaignStartApproval";
import { JobQueue } from "@/lib/queue";
import { internalErrorMessage } from "@/lib/internalError";

export async function POST(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { prisma } = await import("@/lib/db");
        const { userId, teamId } = await getCurrentContext();
        if (!userId || !teamId) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }
        // Every sibling mutating campaigns/* route requires at least MEMBER -
        // without this, a read-only VIEWER could unilaterally launch a live
        // outbound campaign.
        if (!(await checkTeamPermission(userId, teamId, TeamRole.MEMBER))) {
            return NextResponse.json({ error: "Insufficient permissions" }, { status: 403 });
        }

        const { id: campaignId } = await params;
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

        await JobQueue.enqueue("campaign_execution", { campaignId, teamId, userId }, { teamId, priority: 1 });
        // Queued means started. The worker marks the campaign active too, so a status not saved here is no failed start.
        await prisma.campaign.update({
            where: { id: campaignId },
            data: { status: "active" },
        }).catch((error) => console.error("Campaign status not saved after its start was queued:", campaignId, error));

        return NextResponse.json({
            success: true,
            status: "active",
            campaignId,
        });
    } catch (error: any) {
        console.error("POST /api/campaigns/[id]/run error:", error);
        return NextResponse.json({ error: internalErrorMessage(error, "Internal Server Error") }, { status: 500 });
    }
}
