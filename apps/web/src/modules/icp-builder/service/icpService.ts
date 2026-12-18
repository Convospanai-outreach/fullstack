import { prisma } from "@/lib/db";
import { Prisma } from "@/lib/db";
import { clearOrphanedFit, scoreLeadAgainstCriteria, type IcpFit } from "@/lib/icpScoring";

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
        const existing = await this.getById(teamId, id);
        if (!existing) return null;
        const icp = await prisma.iCP.update({
            where: { id },
            data: {
                ...(input.name && { name: input.name }),
                ...(input.description !== undefined && { description: input.description }),
                ...(input.criteria && { criteria: input.criteria as Prisma.InputJsonValue }),
                ...(input.status && { status: input.status }),
            },
        });
        return icp;
    }

    async delete(teamId: string, id: string) {
        if (!id) return false;
        const existing = await this.getById(teamId, id);
        if (!existing) return false;
        await prisma.iCP.delete({
            where: { id },
        });
        await clearOrphanedFit(prisma, teamId);
        return true;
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
