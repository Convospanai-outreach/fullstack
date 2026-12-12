import { prisma } from "@/lib/db";
import { icpFitRecord } from "../../../../../../packages/db/icpFit";

export * from "../../../../../../packages/db/icpFit";

type ScorableLead = { id: string; jobTitle?: string | null; location?: string | null; domain?: string | null; enrichedData?: unknown };
type RawWriter = Pick<typeof prisma, "$executeRaw">;

/**
 * Scores the lead and writes icpFitScore and enrichedData.icpFit in the database, leaving every other
 * enrichedData key as it is there now (an enrichment saved since the lead was read is kept).
 * Writes nothing if the lead has left that ICP or the criteria were edited since they were read.
 */
export function saveIcpFit(db: RawWriter, icpId: string, criteria: unknown, lead: ScorableLead) {
    const { icpFitScore, icpFit } = icpFitRecord(icpId, criteria, lead);
    return db.$executeRaw`
        UPDATE "Lead"
        SET "enrichedData" = jsonb_set(
                CASE WHEN jsonb_typeof("enrichedData"::jsonb) = 'object' THEN "enrichedData"::jsonb ELSE '{}'::jsonb END,
                '{icpFit}', ${JSON.stringify(icpFit)}::jsonb, true),
            "icpFitScore" = ${icpFitScore}
        WHERE "id" = ${lead.id}
          AND "campaignId" IN (SELECT "id" FROM "Campaign" WHERE "icpId" = ${icpId})
          AND EXISTS (SELECT 1 FROM "ICP" WHERE "id" = ${icpId} AND "criteria"::jsonb = ${JSON.stringify(criteria)}::jsonb FOR SHARE)`;
}

/** Removes the fit of leads that left a campaign with an ICP, so no score from the old ICP stays on them. */
export function clearIcpFit(db: RawWriter, teamId: string, leadIds: string[]) {
    return db.$executeRaw`
        UPDATE "Lead"
        SET "enrichedData" = CASE WHEN jsonb_typeof("enrichedData"::jsonb) = 'object' THEN "enrichedData"::jsonb - 'icpFit' ELSE "enrichedData" END,
            "icpFitScore" = NULL
        WHERE "teamId" = ${teamId} AND "id" = ANY(${leadIds}::text[])
          AND NOT EXISTS (SELECT 1 FROM "Campaign" c WHERE c."id" = "Lead"."campaignId" AND c."icpId" IS NOT NULL)`;
}

/** After a campaign or ICP is deleted: removes the fit of leads that no longer have an ICP to be scored against. */
export async function clearOrphanedFit(db: RawWriter, teamId: string): Promise<void> {
    // Runs after the delete has committed, so a failure here is logged, not returned to the caller.
    try {
        await db.$executeRaw`
        UPDATE "Lead"
        SET "enrichedData" = "enrichedData"::jsonb - 'icpFit', "icpFitScore" = NULL
        WHERE "teamId" = ${teamId} AND jsonb_exists("enrichedData"::jsonb, 'icpFit')
          AND NOT EXISTS (SELECT 1 FROM "Campaign" c WHERE c."id" = "Lead"."campaignId" AND c."icpId" IS NOT NULL)`;
    } catch (error) {
        console.error("[ICP] clearing fit after a delete failed:", error);
    }
}

const CHUNK = 200;

/**
 * Re-scores the given leads (all of the team's leads in campaigns that use this ICP when no ids
 * are given) after the ICP or the leads' data changed. Returns how many were scored. Stops when the
 * ICP is edited again meanwhile: the run that edit started scores against the newer criteria.
 */
export async function rescoreIcpLeads(teamId: string, icpId: string, leadIds?: string[]): Promise<number> {
    const icp = await prisma.iCP.findFirst({ where: { id: icpId, teamId }, select: { id: true, criteria: true, updatedAt: true } });
    if (!icp) return 0;
    let scored = 0;
    let cursor: string | undefined;
    for (;;) {
        if (scored > 0) {
            const now = await prisma.iCP.findFirst({ where: { id: icpId, teamId }, select: { updatedAt: true } });
            if (!now || now.updatedAt.getTime() !== icp.updatedAt.getTime()) break;
        }
        const leads = await prisma.lead.findMany({
            where: { teamId, campaign: { icpId }, ...(leadIds ? { id: { in: leadIds } } : {}) },
            select: { id: true, jobTitle: true, location: true, domain: true, enrichedData: true },
            orderBy: { id: "asc" },
            take: CHUNK,
            ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        });
        if (!leads.length) break;
        await prisma.$transaction(leads.map((lead) => saveIcpFit(prisma, icp.id, icp.criteria, lead)));
        scored += leads.length;
        if (leads.length < CHUNK) break;
        cursor = leads[leads.length - 1]!.id;
    }
    return scored;
}

/** After leads join or leave a campaign: score them against its ICP, or clear the fit an old ICP left. */
export async function refitMovedLeads(teamId: string, icpId: string | null, leadIds: string[]): Promise<void> {
    if (!leadIds.length) return;
    if (icpId) await rescoreIcpLeads(teamId, icpId, leadIds);
    else await clearIcpFit(prisma, teamId, leadIds);
}
