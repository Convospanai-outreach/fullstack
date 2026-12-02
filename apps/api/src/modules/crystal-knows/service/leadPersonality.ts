import { prisma } from "@/lib/db";
import { recordLeadDataSources } from "@/lib/crm/leadDataSource";
import { CrystalService, type CrystalLookupResult } from "./crystalService";
import type { CrystalProfileQuery } from "./crystalClient";

// Finds a lead's Crystal profile and stores it, with how to write to them, on the lead (enrichedData.crystalKnows),
// where drafts, the caller brief and the approval capsule read it. Used by enrichment and by the approval capsule's
// "Look up personality" button. The record id is the same for both, so Crystal never charges twice for one lead.
export async function lookUpLeadPersonality(
    teamId: string,
    leadId: string,
    query: CrystalProfileQuery & { name?: string },
    options: { maxWaitMs?: number } = {}
): Promise<CrystalLookupResult> {
    const result = await CrystalService.findOrCreateProfile(teamId, query, { recordId: `lead:${leadId}`, maxWaitMs: options.maxWaitMs ?? 20_000 });
    if (result.state !== "found") return result;

    // Best-effort (null on failure): the profile is stored without guidance rather than not at all.
    const guidance = await CrystalService.generatePersonalityGuidance(teamId, {
        id: result.profile.id,
        objective: "communicate effectively with this person",
    });
    const current = await prisma.lead.findUnique({ where: { id: leadId }, select: { enrichedData: true } });
    const currentEnrichedData = (current?.enrichedData as Record<string, any>) || {};
    await prisma.lead.update({
        where: { id: leadId },
        data: {
            enrichedData: {
                ...currentEnrichedData,
                crystalKnows: {
                    profileId: result.profile.id,
                    personalities: result.profile.personalities ?? null,
                    guidance,
                    receivedAt: new Date().toISOString(),
                },
            },
        },
    });
    await recordLeadDataSources([{ leadId, field: "enrichedData.crystalKnows", source: "CRYSTAL_KNOWS", value: result.profile.id }]);
    return result;
}
