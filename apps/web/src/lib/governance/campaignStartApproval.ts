import { prisma } from "@/lib/db";
import { computeAutoDenyAt, resolveApprovalTier } from "@/modules/governance/approvalPolicy";
import { getBreakerState } from "@/modules/governance/breakerState";
import { checkPlacementGate, type PlacementGate } from "@/lib/campaigns/placementGate";
import { AUDIENCE_NOT_READY, namesTitle } from "../../../../../packages/db/leadCheck";

export type CampaignStartGate =
    | { allowed: true }
    | { allowed: false; status: 202; body: { status: "pending_approval"; approvalId: string; message: string } }
    | { allowed: false; status: 409; body: typeof AUDIENCE_NOT_READY }
    | Extract<PlacementGate, { allowed: false }>;

const ACTION_TYPE = "CAMPAIGN_START";
const PENDING_MESSAGE = "This team requires approval before a campaign starts. An approval request is waiting for an admin; start the campaign again once it is approved.";

/**
 * Enforces OrganizationPolicy.requiresApprovalForCampaign for the routes that start a
 * campaign. A no-op unless the team turned the policy on (and, unlike governance/guard's
 * enforcePolicy, a team with no policy row is simply unrestricted rather than an error).
 *
 * With the policy on, a start needs an APPROVED CAMPAIGN_START request for that campaign.
 * Otherwise the existing PENDING request is reported, or a new one is filed - also after a
 * rejection or an auto-deny, which would otherwise leave the campaign unstartable for good.
 */
export async function checkCampaignStartApproval({
    teamId,
    userId,
    campaignId,
}: {
    teamId: string;
    userId: string;
    campaignId: string;
}): Promise<CampaignStartGate> {
    // A fresh red inbox placement result blocks every start path before any approval request is filed.
    const placement = await checkPlacementGate(teamId, campaignId);
    if (!placement.allowed) return placement;

    const policy = await prisma.organizationPolicy.findUnique({
        where: { organizationId: teamId },
        select: { requiresApprovalForCampaign: true, requiresLeadCheck: true },
    });
    // With the lead check on, no lead of an audience that names no job title could pass: the campaign would send nothing.
    if (policy?.requiresLeadCheck) {
        const campaign = await prisma.campaign.findFirst({ where: { id: campaignId, teamId }, select: { icp: { select: { criteria: true } } } });
        if (campaign?.icp && !namesTitle(campaign.icp.criteria)) return { allowed: false, status: 409, body: AUDIENCE_NOT_READY };
    }
    if (!policy?.requiresApprovalForCampaign) return { allowed: true };

    // Two simultaneous starts must not each file a request: look and create under a lock held for
    // this campaign until the transaction ends, so the second start sees the first one's request.
    // Read before the transaction: it uses its own connection, and nesting it inside could starve the pool.
    const tier = resolveApprovalTier(ACTION_TYPE);
    const breakerState = await getBreakerState(teamId);
    return prisma.$transaction(async (tx): Promise<CampaignStartGate> => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(7402, hashtext(${campaignId}))`;

        const latest = await tx.approvalRequest.findFirst({
            where: { teamId, entityType: "Campaign", entityId: campaignId, actionType: ACTION_TYPE },
            orderBy: { createdAt: "desc" },
        });
        if (latest?.status === "APPROVED") return { allowed: true };
        if (latest?.status === "PENDING") {
            return { allowed: false, status: 202, body: { status: "pending_approval", approvalId: latest.id, message: PENDING_MESSAGE } };
        }

        const created = await tx.approvalRequest.create({
            data: {
                teamId,
                requesterId: userId,
                entityType: "Campaign",
                entityId: campaignId,
                actionType: ACTION_TYPE,
                status: "PENDING",
                tier,
                autoDenyAt: computeAutoDenyAt(tier, new Date(), breakerState !== "CLOSED"),
                reason: "Campaign start requires approval under this team's policy",
                payload: { campaignId },
            },
        });
        return { allowed: false, status: 202, body: { status: "pending_approval", approvalId: created.id, message: PENDING_MESSAGE } };
    });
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
