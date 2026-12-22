import { prisma } from "@/lib/db";
import { Prisma } from "@prisma/client";
import { rescoreIcpLeads, scoreLeadAgainstCriteria, type IcpFit } from "./icpFit";
import { clearOrphanedFit } from "@/modules/icp-builder/service/icpFit";

type ICPInput = {
    name: string;
    description?: string;
    criteria: any;
    status?: string;
};

type ICPFilter = {
    status?: string;
};

class ICPService {
    async create(teamId: string, input: ICPInput) {
        const icp = await prisma.iCP.create({
            data: {
                teamId,
                name: input.name,
                description: input.description ?? null,
                criteria: input.criteria as Prisma.InputJsonValue,
                status: input.status || "active",
            },
        });
        return icp;
    }

    async list(teamId: string, filter: ICPFilter = {}) {
        const where: any = { teamId };
        if (filter.status) {
            where.status = filter.status;
        }

        const icps = await prisma.iCP.findMany({
            where,
            orderBy: { createdAt: "desc" },
        });
        return icps;
    }

    async getById(teamId: string, id: string) {
        if (!id) return null;
        const icp = await prisma.iCP.findFirst({
            where: { id, teamId },
        });
        return icp;
    }

    async update(teamId: string, id: string, input: Partial<ICPInput>) {
        if (!id) return null;
        // A save that does not name the must-haves (a tab opened before they were ticked) keeps the stored ones.
        const stored = input.criteria ? ((await this.getById(teamId, id))?.criteria as { mustHaves?: Prisma.JsonValue } | null | undefined)?.mustHaves : undefined;
        const criteria = stored === undefined ? input.criteria : { mustHaves: stored, ...input.criteria };
        // Scoped by teamId here too, not just via getById's pre-check - the
        // mutation's own safety must not depend solely on a separate
        // pre-check holding true (see OPEN-99/109/110/118/120/121/122/123/
        // 127/128/150/166 for the same anti-pattern). ICP has no compound
        // unique on (id, teamId), so update() can't take teamId directly -
        // updateMany() is used instead.
        const result = await prisma.iCP.updateMany({
            where: { id, teamId },
            data: {
                ...(input.name && { name: input.name }),
                ...(input.description !== undefined && { description: input.description }),
                ...(criteria && { criteria: criteria as Prisma.InputJsonValue }),
                ...(input.status && { status: input.status }),
            },
        });
        if (result.count === 0) return null;
        // Stored fit scores were made against the old criteria. Not awaited: a large campaign
        // takes longer than the request may.
        if (input.criteria) {
            void rescoreIcpLeads(teamId, id).catch((error) => console.error("[ICP] re-scoring after an edit failed:", error));
        }
        return this.getById(teamId, id);
    }

    async delete(teamId: string, id: string) {
        if (!id) return false;
        // Scoped by teamId here too, not just via getById's pre-check - same
        // reasoning as update(). deleteMany() is used since delete() can't
        // take teamId without a compound unique on (id, teamId).
        const result = await prisma.iCP.deleteMany({
            where: { id, teamId },
        });
        if (result.count) await clearOrphanedFit(prisma, teamId);
        return result.count > 0;
    }

    // Helper: Match a lead against ICP criteria. No score (nothing could be checked) is not a match.
    async matchLead(teamId: string, icpId: string, leadData: any): Promise<boolean> {
        const score = await this.scoreLead(teamId, icpId, leadData);
        return score.fit !== null && score.fit >= 50; // Threshold
    }

    // Fit (0-100, or null when nothing could be checked) for loose lead data, by the shared rules
    // (packages/db/icpFit.ts). totalScore is the fit, 0 when there is none.
    async scoreLead(teamId: string, icpId: string, leadData: any): Promise<IcpFit & { totalScore: number }> {
        const icp = await this.getById(teamId, icpId);
        if (!icp) throw new Error("ICP not found");
        const result = scoreLeadAgainstCriteria(icp.criteria, {
            jobTitle: leadData?.jobTitle ?? null,
            location: leadData?.location ?? null,
            enrichedData: {
                industry: leadData?.industry,
                company_size: leadData?.companySize,
                annual_revenue: leadData?.revenue,
                websiteSignals: leadData?.websiteSignals,
            },
        });
        return { ...result, totalScore: result.fit ?? 0 };
    }
}

export const icpService = new ICPService();
