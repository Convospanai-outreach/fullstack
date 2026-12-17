// ICP fit uses the rules both apps share (packages/db/icpFit.ts). The campaign routes have the ICP
// row and the lead rows in hand, so they score here instead of an apps/api round-trip per lead.
export {
    icpFitWrite,
    scoreLeadAgainstCriteria,
    storedIcpFit,
    priorityScore,
    valuePotential,
    readIcpProfile,
    leadFactsFrom,
    dealRole,
    leadFitView,
    currentWebsiteSignals,
    FIT_DIMENSIONS,
    SIGNAL_KEYS,
    SIGNAL_LABELS,
    DEFAULT_CHALLENGE_SIGNALS,
    DEFAULT_TRIGGER_SIGNALS,
    DECISION_PROCESSES,
    DECISION_PROCESS_LABELS,
} from "../../../../packages/db/icpFit";
export type {
    IcpFit,
    IcpProfile,
    StoredIcpFit,
    FitDimension,
    FitStatus,
    SignalKey,
    DecisionProcess,
    DealRole,
    Range,
    LeadFitView,
} from "../../../../packages/db/icpFit";

import type { prisma } from "@/lib/db";
import { icpFitRecord } from "../../../../packages/db/icpFit";

type RawWriter = Pick<typeof prisma, "$executeRaw">;
type ScorableLead = { id: string; jobTitle?: string | null; location?: string | null; domain?: string | null; enrichedData?: unknown };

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

/** Removes the fit of leads moved to a campaign without an ICP, so no score from the old ICP stays on them. */
export function clearIcpFit(db: RawWriter, teamId: string, leadIds: string[]) {
    return db.$executeRaw`
        UPDATE "Lead"
        SET "enrichedData" = CASE WHEN jsonb_typeof("enrichedData"::jsonb) = 'object' THEN "enrichedData"::jsonb - 'icpFit' ELSE "enrichedData" END,
            "icpFitScore" = NULL
        WHERE "teamId" = ${teamId} AND "id" = ANY(${leadIds}::text[])
          AND NOT EXISTS (SELECT 1 FROM "Campaign" c JOIN "ICP" i ON i."id" = c."icpId"
                          WHERE c."id" = "Lead"."campaignId" AND i."teamId" = "Lead"."teamId")`;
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

/** After leads join or leave a campaign: score them against its ICP, or clear the fit an old ICP left. */
export async function refitMovedLeads(db: typeof prisma, teamId: string, icpId: string | null, leadIds: string[]): Promise<void> {
    if (!leadIds.length) return;
    const icp = icpId ? await db.iCP.findFirst({ where: { id: icpId, teamId }, select: { id: true, criteria: true } }) : null;
    if (!icp) {
        await clearIcpFit(db, teamId, leadIds);
        return;
    }
    const leads = await db.lead.findMany({
        where: { id: { in: leadIds }, teamId },
        select: { id: true, jobTitle: true, location: true, domain: true, enrichedData: true },
    });
    const written = await db.$transaction(leads.map((lead) => saveIcpFit(db, icp.id, icp.criteria, lead)));
    await refitTurnedDown(db, teamId, icp.id, leads.map((lead) => lead.id), written);
}

const LOCKED_CHUNK = 50; // rows stay locked while their scores are written one by one

/**
 * Scores again, with their rows locked, the leads whose fit write affected no row (they changed since they
 * were read). `written` holds the row counts in the order of `leadIds`. The caller's own writes are
 * committed by now, so a failure here is logged, not thrown.
 */
export async function refitTurnedDown(db: typeof prisma, teamId: string, icpId: string, leadIds: string[], written: unknown[]): Promise<void> {
    const turnedDown = leadIds.filter((_, i) => written[i] === 0);
    try {
        for (let from = 0; from < turnedDown.length; from += LOCKED_CHUNK) {
            const ids = turnedDown.slice(from, from + LOCKED_CHUNK);
            await db.$transaction(async (tx) => {
                await tx.$queryRaw`SELECT "id" FROM "Lead" WHERE "id" = ANY(${ids}::text[]) AND "teamId" = ${teamId} ORDER BY "id" FOR UPDATE`;
                const icp = await tx.iCP.findFirst({ where: { id: icpId, teamId }, select: { id: true, criteria: true } });
                if (!icp) return;
                const leads = await tx.lead.findMany({
                    where: { id: { in: ids }, teamId },
                    select: { id: true, jobTitle: true, location: true, domain: true, enrichedData: true },
                });
                for (const lead of leads) await saveIcpFit(tx, icp.id, icp.criteria, lead);
            }, { timeout: 30_000 });
        }
    } catch (error) {
        console.error("[ICP] scoring a changed lead again failed:", error);
    }
}
