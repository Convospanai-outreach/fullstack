import { prisma } from "@/lib/db";
import { Prisma } from "@prisma/client";
import { icpFitWrite } from "../../../../../../packages/db/icpFit";

export * from "../../../../../../packages/db/icpFit";

type ScorableLead = { jobTitle?: string | null; location?: string | null; enrichedData?: unknown };

/** Lead data to save after scoring a lead against its campaign's ICP. */
export function icpFitUpdate(
    icpId: string,
    criteria: unknown,
    lead: ScorableLead,
): { icpFitScore: number | null; enrichedData: Prisma.InputJsonObject } {
    const { icpFitScore, enrichedData } = icpFitWrite(icpId, criteria, lead);
    return { icpFitScore, enrichedData: enrichedData as Prisma.InputJsonObject };
}

const CHUNK = 200;

/**
 * Re-scores the given leads (all of the team's leads in campaigns that use this ICP when no ids
 * are given) after the ICP or the leads' data changed. Returns how many were scored.
 */
export async function rescoreIcpLeads(teamId: string, icpId: string, leadIds?: string[]): Promise<number> {
    const icp = await prisma.iCP.findFirst({ where: { id: icpId, teamId }, select: { id: true, criteria: true } });
    if (!icp) return 0;
    let scored = 0;
    let cursor: string | undefined;
    for (;;) {
        const leads = await prisma.lead.findMany({
            where: { teamId, campaign: { icpId }, ...(leadIds ? { id: { in: leadIds } } : {}) },
            select: { id: true, jobTitle: true, location: true, enrichedData: true },
            orderBy: { id: "asc" },
            take: CHUNK,
            ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        });
        if (!leads.length) break;
        await prisma.$transaction(
            leads.map((lead) => prisma.lead.update({ where: { id: lead.id }, data: icpFitUpdate(icp.id, icp.criteria, lead) })),
        );
        scored += leads.length;
        if (leads.length < CHUNK) break;
        cursor = leads[leads.length - 1]!.id;
    }
    return scored;
}
