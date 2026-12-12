import { prisma } from "@/lib/db";
import { icpFitRecord } from "../../../../../../packages/db/icpFit";

export * from "../../../../../../packages/db/icpFit";

type ScorableLead = { id: string; jobTitle?: string | null; location?: string | null; domain?: string | null; enrichedData?: unknown };
type RawWriter = Pick<typeof prisma, "$executeRaw">;

/**
 * Scores the lead and writes icpFitScore and enrichedData.icpFit in the database, leaving every other
 * enrichedData key as it is there now (an enrichment saved since the lead was read is kept).
 * Writes nothing if the lead has left that ICP, or if the criteria or the lead fields the score is made
 * from changed since they were read.
 */
export function saveIcpFit(db: RawWriter, icpId: string, criteria: unknown, lead: ScorableLead) {
    const { icpFitScore, icpFit } = icpFitRecord(icpId, criteria, lead);
    const data = lead.enrichedData;
    // The enrichment the score was read from: everything but an earlier score.
    const { icpFit: _earlier, ...scoredFrom } = (data && typeof data === "object" && !Array.isArray(data) ? data : {}) as Record<string, unknown>;
    return db.$executeRaw`
        UPDATE "Lead"
        SET "enrichedData" = jsonb_set(
                CASE WHEN jsonb_typeof("enrichedData"::jsonb) = 'object' THEN "enrichedData"::jsonb ELSE '{}'::jsonb END,
                '{icpFit}', ${JSON.stringify(icpFit)}::jsonb, true),
            "icpFitScore" = ${icpFitScore}
        WHERE "id" = ${lead.id}
          AND "jobTitle" IS NOT DISTINCT FROM ${lead.jobTitle ?? null}
          AND "location" IS NOT DISTINCT FROM ${lead.location ?? null}
          AND "domain" IS NOT DISTINCT FROM ${lead.domain ?? null}
          AND CASE WHEN jsonb_typeof("enrichedData"::jsonb) = 'object' THEN "enrichedData"::jsonb - 'icpFit' ELSE '{}'::jsonb END
              = ${JSON.stringify(scoredFrom)}::jsonb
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
export function clearOrphanedFit(db: RawWriter, teamId: string) {
    return db.$executeRaw`
        UPDATE "Lead"
        SET "enrichedData" = "enrichedData"::jsonb - 'icpFit', "icpFitScore" = NULL
        WHERE "teamId" = ${teamId} AND jsonb_exists("enrichedData"::jsonb, 'icpFit')
          AND NOT EXISTS (SELECT 1 FROM "Campaign" c WHERE c."id" = "Lead"."campaignId" AND c."icpId" IS NOT NULL)`;
}

const CHUNK = 200;

/**
 * Re-scores the given leads (all of the team's leads in campaigns that use this ICP when no ids
 * are given) after the ICP or the leads' data changed. Returns how many scores were saved. Stops when the
 * criteria are edited meanwhile: the run that edit started scores against the newer ones.
 * A lead whose write is turned down (it changed since it was read) is read and scored once more.
 */
export async function rescoreIcpLeads(teamId: string, icpId: string, leadIds?: string[], retry = true): Promise<number> {
    const icp = await prisma.iCP.findFirst({ where: { id: icpId, teamId }, select: { id: true, criteria: true } });
    if (!icp) return 0;
    let scored = 0;
    let after: string | undefined;
    const turnedDown: string[] = [];
    for (;;) {
        if (after !== undefined) {
            const now = await prisma.iCP.findFirst({ where: { id: icpId, teamId }, select: { criteria: true } });
            if (!now || JSON.stringify(now.criteria) !== JSON.stringify(icp.criteria)) break;
        }
        const leads = await prisma.lead.findMany({
            // Paged by id value: a Prisma cursor on a lead deleted meanwhile would end the run.
            where: { teamId, campaign: { icpId }, id: { ...(leadIds ? { in: leadIds } : {}), ...(after ? { gt: after } : {}) } },
            select: { id: true, jobTitle: true, location: true, domain: true, enrichedData: true },
            orderBy: { id: "asc" },
            take: CHUNK,
        });
        if (!leads.length) break;
        const written = await prisma.$transaction(leads.map((lead) => saveIcpFit(prisma, icp.id, icp.criteria, lead)));
        const refused = leads.filter((_, i) => written[i] === 0).map((lead) => lead.id);
        turnedDown.push(...refused);
        scored += leads.length - refused.length;
        if (leads.length < CHUNK) break;
        after = leads[leads.length - 1]!.id;
    }
    if (retry && turnedDown.length) scored += await rescoreIcpLeads(teamId, icpId, turnedDown, false);
    return scored;
}

/** After leads join or leave a campaign: score them against its ICP, or clear the fit an old ICP left. */
export async function refitMovedLeads(teamId: string, icpId: string | null, leadIds: string[]): Promise<void> {
    if (!leadIds.length) return;
    if (icpId) await rescoreIcpLeads(teamId, icpId, leadIds);
    else await clearIcpFit(prisma, teamId, leadIds);
}
