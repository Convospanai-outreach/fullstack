import { prisma } from "@/lib/db";
import { refitMovedLeads } from "@/modules/icp-builder/service/icpFit";
import { SequenceService } from "@/lib/sequenceService";

function pickWeightedVariant<T extends { weight: number }>(variants: T[]): T | null {
    if (variants.length === 0) return null;
    const totalWeight = variants.reduce((sum, v) => sum + v.weight, 0);
    let random = Math.random() * totalWeight;
    for (const variant of variants) {
        random -= variant.weight;
        if (random <= 0) return variant;
    }
    return variants[0];
}

// The lead list is read once, before the loop, so the NEW check is repeated in the write:
// an opt-out saved in the meantime keeps its status and that lead gets no step.
async function queueIfStillNew(leadId: string) {
    const { count } = await prisma.lead.updateMany({ where: { id: leadId, status: "NEW" }, data: { status: "QUEUED" } });
    return count > 0;
}

export class CampaignService {
    static async createCampaign(data: {
        name: string;
        description?: string;
        targetCount?: number;
        teamId: string;
        aiConfig?: any;
        type?: string;
        scheduledStart?: Date | string | null;
    }) {
        const createData: any = {
            name: data.name,
            targetCount: data.targetCount || 0,
            status: "draft",
            teamId: data.teamId,
            aiConfig: data.aiConfig,
            type: data.type || "standard",
            scheduledStart: data.scheduledStart ? new Date(data.scheduledStart) : null
        };
        if (data.description !== undefined) {
            createData.description = data.description;
        }
        return await prisma.campaign.create({
            data: createData
        });
    }

    static async addLeadsToCampaign(campaignId: string, leadIds: string[], teamId: string) {
        // Update leads to belong to this campaign - scoped to teamId so a caller can't
        // pull another team's leads into their own campaign by guessing/enumerating IDs.
        await prisma.lead.updateMany({
            where: { id: { in: leadIds }, teamId },
            data: { campaignId }
        });
        const campaign = await prisma.campaign.findUnique({ where: { id: campaignId }, select: { icpId: true } });
        await refitMovedLeads(teamId, campaign?.icpId ?? null, leadIds);

        // Update target count
        const count = await prisma.lead.count({ where: { campaignId } });
        await prisma.campaign.update({
            where: { id: campaignId },
            data: { targetCount: count }
        });

        // Log Activity
        await prisma.activity.create({
            data: {
                type: "CAMPAIGN_UPDATE",
                message: `Added ${leadIds.length} leads to campaign`,
                campaignId,
                meta: { count: leadIds.length }
            }
        });
    }

    static async startCampaign(campaignId: string) {
        const campaign = await prisma.campaign.findUnique({
            where: { id: campaignId },
            include: { leadList: true, variants: true }
        });

        if (!campaign) throw new Error("Campaign not found");

        // Update status
        await prisma.campaign.update({
            where: { id: campaignId },
            data: { status: "active" }
        });

        // Log Activity
        await prisma.activity.create({
            data: {
                type: "CAMPAIGN_STATUS",
                message: "Campaign started",
                campaignId,
                meta: { status: "active" }
            }
        });

        // Trigger sequence for all leads in campaign
        for (const lead of campaign.leadList) {
            if (lead.status === "NEW") {
                const selectedVariant = pickWeightedVariant(campaign.variants);

                // A lead we can email goes straight to email: the server cannot send on LinkedIn,
                // so the LinkedIn chain stops at CONNECT and never reaches its EMAIL step.
                if (lead.email) {
                    if (!(await queueIfStillNew(lead.id))) continue;
                    console.log(`Starting email-only sequence for lead ${lead.id}`);
                    await SequenceService.scheduleStep(lead.id, "", "EMAIL", 0, campaign.teamId ?? undefined, selectedVariant?.id);
                } else if (lead.linkedIn) {
                    if (!(await queueIfStillNew(lead.id))) continue;
                    console.log(`Starting sequence for lead ${lead.id} with variant ${selectedVariant?.id || 'default'}`);
                    await SequenceService.startSequence(lead.id, lead.linkedIn, campaign.teamId ?? undefined, selectedVariant?.id);
                }
            }
        }
    }

    static async pauseCampaign(campaignId: string) {
        await prisma.campaign.update({
            where: { id: campaignId },
            data: { status: "paused" }
        });

        // Log Activity
        await prisma.activity.create({
            data: {
                type: "CAMPAIGN_STATUS",
                message: "Campaign paused",
                campaignId,
                meta: { status: "paused" }
            }
        });
        // Note: In a real system, we would also need to cancel pending jobs for this campaign
    }

    static async getCampaignStats(campaignId: string) {
        const campaign = await prisma.campaign.findUnique({
            where: { id: campaignId },
            include: { _count: { select: { leadList: true } } }
        });

        if (!campaign) throw new Error("Campaign not found");

        const connectedCount = await prisma.lead.count({
            where: { campaignId, status: "CONNECTED" }
        });

        const repliedCount = await prisma.lead.count({
            where: { campaignId, status: "REPLIED" }
        });

        return {
            total: campaign._count.leadList,
            connected: connectedCount,
            replied: repliedCount,
            status: campaign.status
        };
    }

    static async listCampaigns(teamId: string) {
        return await prisma.campaign.findMany({
            where: { teamId },
            orderBy: { createdAt: "desc" },
            include: { _count: { select: { leadList: true } } }
        });
    }
}
