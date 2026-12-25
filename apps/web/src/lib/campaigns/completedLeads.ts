import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";

/**
 * Campaign.completedCount is only raised by the direct-send worker, so a sequence campaign stays at 0. A sequence lead
 * is completed when it went through every step, or left because it replied or booked a meeting ("reply_*" is an
 * outcome a person marked in the Action Inbox). The higher of the two numbers is returned, so a campaign that used
 * both is not counted twice.
 */
export async function withCompletedLeads<T extends { id: string; completedCount: number }>(teamId: string, campaigns: T[]): Promise<T[]> {
    if (campaigns.length === 0) return campaigns;
    const finished = await prisma.$queryRaw<Array<{ campaignId: string; completed: number }>>`
        SELECT "campaignId", COUNT(DISTINCT "leadId")::int AS "completed"
        FROM "SequenceEnrollment"
        WHERE "teamId" = ${teamId}
          AND "campaignId" IN (${Prisma.join(campaigns.map((campaign) => campaign.id))})
          AND ("status" = 'COMPLETED' OR ("status" = 'EXITED'
               AND ("exitReason" IN ('replied', 'meeting_booked') OR starts_with("exitReason", 'reply_'))))
        GROUP BY "campaignId"`;
    const byCampaign = new Map(finished.map((row) => [row.campaignId, row.completed]));
    return campaigns.map((campaign) => ({ ...campaign, completedCount: Math.max(campaign.completedCount, byCampaign.get(campaign.id) ?? 0) }));
}
