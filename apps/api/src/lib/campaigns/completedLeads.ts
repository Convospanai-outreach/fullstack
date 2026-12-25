import { prisma } from "@/lib/db";

/**
 * Campaign.completedCount is only raised by the direct-send worker, so a sequence campaign stays at 0. A sequence lead
 * is completed when it went through every step, or left because it replied or booked a meeting. The higher of the two
 * numbers is returned, so a campaign that used both is not counted twice.
 */
export async function withCompletedLeads<T extends { id: string; completedCount: number }>(teamId: string, campaigns: T[]): Promise<T[]> {
    if (campaigns.length === 0) return campaigns;
    const finished = await prisma.sequenceEnrollment.findMany({
        where: {
            teamId,
            campaignId: { in: campaigns.map((campaign) => campaign.id) },
            OR: [{ status: "COMPLETED" }, { status: "EXITED", exitReason: { in: ["replied", "meeting_booked"] } }],
        },
        distinct: ["campaignId", "leadId"],
        select: { campaignId: true },
    });
    const byCampaign = new Map<string | null, number>();
    for (const { campaignId } of finished) byCampaign.set(campaignId, (byCampaign.get(campaignId) ?? 0) + 1);
    return campaigns.map((campaign) => ({ ...campaign, completedCount: Math.max(campaign.completedCount, byCampaign.get(campaign.id) ?? 0) }));
}
