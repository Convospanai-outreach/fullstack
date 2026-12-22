import { prisma } from "@/lib/db";
import { namesTitle } from "../../../../../packages/db/leadCheck";

/**
 * The approved CAMPAIGN_START request for a campaign, if the latest request is approved. The
 * latest one decides, as in the web app's campaign start routes, which also file the request
 * (apps/web/src/lib/governance/campaignStartApproval.ts).
 */
export async function findApprovedCampaignStartId(teamId: string, campaignId: string): Promise<string | null> {
    const latest = await prisma.approvalRequest.findFirst({
        where: { teamId, entityType: "Campaign", entityId: campaignId, actionType: "CAMPAIGN_START" },
        orderBy: { createdAt: "desc" },
        select: { id: true, status: true },
    });
    return latest?.status === "APPROVED" ? latest.id : null;
}

/**
 * True when the team's policy requires approval to start campaigns and this campaign has none.
 * A team with no policy row is unrestricted; a missing campaignId can never be approved.
 */
export async function campaignStartNeedsApproval(teamId: string, campaignId: unknown): Promise<boolean> {
    const policy = await prisma.organizationPolicy.findUnique({
        where: { organizationId: teamId },
        select: { requiresApprovalForCampaign: true },
    });
    if (!policy?.requiresApprovalForCampaign) return false;
    if (typeof campaignId !== "string" || !campaignId) return true;
    return (await findApprovedCampaignStartId(teamId, campaignId)) === null;
}

/**
 * True when the team's lead check holds first messages and the campaign's audience names no job title: none of its
 * leads could pass, so the campaign would start and send nothing.
 */
export async function campaignAudienceNotReady(teamId: string, campaignId: string): Promise<boolean> {
    const policy = await prisma.organizationPolicy.findUnique({
        where: { organizationId: teamId },
        select: { requiresLeadCheck: true },
    });
    if (!policy?.requiresLeadCheck) return false;
    const campaign = await prisma.campaign.findFirst({ where: { id: campaignId, teamId }, select: { icp: { select: { criteria: true } } } });
    return !!campaign?.icp && !namesTitle(campaign.icp.criteria);
}

// Team roles that hold Permission.RESOLVE_APPROVALS (see lib/permissions).
const APPROVER_ROLES = ["owner", "admin"];

/**
 * True when the reviewer filed this campaign start request themselves and another active owner
 * or admin could approve it instead. A team whose only approver is the requester can still
 * approve its own starts, so turning the policy on never leaves its campaigns stuck.
 */
export async function isBlockedSelfApproval(
    approval: { teamId: string; actionType: string; requesterId: string | null },
    reviewerId: string
): Promise<boolean> {
    if (approval.actionType !== "CAMPAIGN_START" || approval.requesterId !== reviewerId) return false;
    const otherApprovers = await prisma.teamMember.count({
        where: { teamId: approval.teamId, status: "active", role: { in: APPROVER_ROLES }, userId: { not: reviewerId } },
    });
    return otherApprovers > 0;
}
