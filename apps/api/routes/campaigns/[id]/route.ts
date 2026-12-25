import { hasSendingChannel, NO_SENDING_CHANNEL_BODY } from "@/lib/campaigns/sendingChannel";
import { checkPlacementGate } from "@/lib/campaigns/placementGate";
import { campaignAudienceNotReady, campaignStartNeedsApproval } from "@/lib/governance/campaignStartApproval";
import { NextResponse } from "next/server";
import { CampaignService } from "@/lib/campaignService";
import { withCompletedLeads } from "@/lib/campaigns/completedLeads";
import { prisma } from "@/lib/db";
import { getCurrentContext } from "@/lib/auth";
import { APIError, handleAPIError } from "@/lib/apiResponse";
import { authorizeRole, TeamRole } from "@/lib/permissions";
import { parseBody } from "@/lib/validation/parseBody";
import { z } from "zod";
import { clearOrphanedFit } from "@/modules/icp-builder/service/icpFit";
import { AUDIENCE_NOT_READY } from "../../../../../packages/db/leadCheck";

// Campaign.status is a free-form String column; these are the values the app
// actually writes (campaignService, campaign-worker, orchestrator/run).
const CAMPAIGN_STATUSES = ["draft", "active", "paused", "completed", "scheduled"] as const;

const patchCampaignSchema = z.object({
    action: z.enum(["start", "pause"]).optional(),
    status: z.enum(CAMPAIGN_STATUSES).optional(),
    leadIds: z.array(z.string().min(1)).optional(),
    name: z.string().min(1).max(200).optional(),
    description: z.string().max(1000).nullable().optional(),
    draftGenerationMode: z.enum(["REALTIME", "BATCH"]).optional(),
});

async function requireCampaignContext(id: string, requiredRole: TeamRole) {
    const { userId, teamId } = await getCurrentContext();
    if (!userId || !teamId) {
        throw new APIError("Unauthorized", 401, "UNAUTHORIZED");
    }

    await authorizeRole(userId, teamId, requiredRole);

    const campaign = await prisma.campaign.findFirst({
        where: { id, teamId },
        include: { leadList: true },
    });

    if (!campaign) {
        throw new APIError("Campaign not found", 404, "NOT_FOUND");
    }

    return { campaign, teamId };
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const { id } = await params;
        const { campaign, teamId } = await requireCampaignContext(id, TeamRole.VIEWER);
        const stats = await CampaignService.getCampaignStats(id);
        const [counted] = await withCompletedLeads(teamId, [campaign]);
        return NextResponse.json({
            ...counted,
            leads: campaign.leadList,
            stats,
        });
    } catch (error) {
        return handleAPIError(error);
    }
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const { id } = await params;
        const { teamId, campaign } = await requireCampaignContext(id, TeamRole.MEMBER);
        const parsed = await parseBody(req, patchCampaignSchema);
        if (!parsed.ok) return parsed.response;
        const body = parsed.data;
        const starting = body.action === "start" || body.status === "active";
        // Each look-up reads the mode when it ends, so the mode can't change after start without
        // stranding in-flight leads.
        if (body.draftGenerationMode !== undefined && campaign.status !== "draft") {
            throw new APIError("Draft generation mode can only be changed before the campaign starts", 409, "CONFLICT");
        }
        // Every check that can refuse a start runs before anything is written.
        if (starting) {
            if (!(await hasSendingChannel(teamId))) {
                return NextResponse.json(NO_SENDING_CHANNEL_BODY, { status: 409 });
            }
            const placement = await checkPlacementGate(teamId, id);
            if (!placement.allowed) return NextResponse.json(placement.body, { status: placement.status });
            if (await campaignAudienceNotReady(teamId, id)) return NextResponse.json(AUDIENCE_NOT_READY, { status: 409 });
            if (await campaignStartNeedsApproval(teamId, id)) {
                return NextResponse.json({ error: "APPROVAL_REQUIRED" }, { status: 403 });
            }
        }
        // Applied first so a combined { status: "active", draftGenerationMode } request starts with the new mode.
        if (body.draftGenerationMode !== undefined) {
            await prisma.campaign.update({ where: { id }, data: { draftGenerationMode: body.draftGenerationMode } });
        }
        if (starting) {
            await CampaignService.startCampaign(id);
        } else if (body.action === "pause" || body.status === "paused") {
            await CampaignService.pauseCampaign(id);
        } else if (body.leadIds) {
            await CampaignService.addLeadsToCampaign(id, body.leadIds, teamId);
        } else {
            const allowedUpdates: Record<string, unknown> = {};
            if (body.name !== undefined) allowedUpdates.name = body.name;
            if (body.description !== undefined) allowedUpdates.description = body.description;
            if (body.status !== undefined) allowedUpdates.status = body.status;

            if (Object.keys(allowedUpdates).length === 0 && body.draftGenerationMode === undefined) {
                throw new APIError("No valid update fields provided", 400, "VALIDATION_ERROR");
            }

            // Draft means never started; settings that are locked at start rely on that. The condition is
            // part of the write so a start arriving at the same moment cannot be undone.
            if (allowedUpdates.status === "draft") {
                const { count } = await prisma.campaign.updateMany({ where: { id, status: "draft" }, data: allowedUpdates });
                if (count === 0) throw new APIError("A campaign that has started cannot go back to draft", 409, "CONFLICT");
            } else if (Object.keys(allowedUpdates).length > 0) {
                await prisma.campaign.update({
                    where: { id },
                    data: allowedUpdates,
                });
            }
        }

        return NextResponse.json({ success: true });
    } catch (error) {
        return handleAPIError(error);
    }
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const { id } = await params;
        const { teamId } = await requireCampaignContext(id, TeamRole.ADMIN);
        await prisma.campaign.deleteMany({ where: { id, teamId } });
        await clearOrphanedFit(prisma, teamId);
        return NextResponse.json({ success: true });
    } catch (error) {
        return handleAPIError(error);
    }
}
