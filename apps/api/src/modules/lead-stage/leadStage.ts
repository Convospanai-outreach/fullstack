import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { stagePatch, type LeadStage, type Lost, type StageCause } from "../../../../../packages/db/leadStage";

/** Our prisma client (an extended one, so not a plain PrismaClient) or a transaction of it. */
type LeadWriter = { lead: { findFirst: (args: any) => Promise<any>; update: (args: any) => Promise<any> } };

export type StageMove = {
    leadId: string;
    teamId: string;
    to: LeadStage;
    cause: StageCause;
    /** Shown to people in the lead's timeline. */
    why: string;
    userId?: string | null | undefined;
    /** Why it was lost, for a move to CLOSED_LOST. */
    lost?: Lost | undefined;
    /** The stage the decision was made on. The lead does not move when it is in another one by now. */
    from?: string;
    /** Extra conditions for the write, such as a status that must not have changed. */
    where?: Omit<Prisma.LeadWhereInput, "id" | "teamId" | "pipelineState">;
    /** Other columns to save in the same write. */
    data?: Prisma.LeadUpdateInput;
};

const ATTEMPTS = 3;

/**
 * The one door for a stage change. Moves the lead when the rules allow it (packages/db/leadStage.ts) and logs why, in one
 * write. A stage saved by someone else in between is never overwritten: the rules are applied again to the new one.
 */
export async function moveLeadStage(db: LeadWriter, move: StageMove): Promise<{ moved: boolean; from: string | null }> {
    const { leadId, teamId } = move;
    for (let attempt = 1; ; attempt++) {
        const lead = await db.lead.findFirst({ where: { id: leadId, teamId }, select: { pipelineState: true, hotAt: true } });
        if (!lead || (move.from !== undefined && lead.pipelineState !== move.from)) return { moved: false, from: lead?.pipelineState ?? null };
        const patch = stagePatch(lead, move.to, move);
        if (!patch) return { moved: false, from: lead.pipelineState };
        try {
            const where: Prisma.LeadWhereUniqueInput = { ...move.where, id: leadId, teamId, pipelineState: lead.pipelineState };
            const data: Prisma.LeadUpdateInput = { ...move.data, ...patch };
            await db.lead.update({ where, data });
            return { moved: true, from: lead.pipelineState };
        } catch (error) {
            // P2025: no lead matched, so its stage (or an extra condition) is not what it was.
            if ((error as { code?: string })?.code !== "P2025") throw error;
            if (attempt >= ATTEMPTS) return { moved: false, from: lead.pipelineState };
        }
    }
}

/** Whether the team's switch for the stage rules is on (Settings, Governance). Off for a lead without a team. */
export async function usesStageRules(teamId: string | null | undefined): Promise<boolean> {
    if (!teamId) return false;
    const policy = await prisma.organizationPolicy.findUnique({ where: { organizationId: teamId }, select: { usesStageRules: true } });
    return policy?.usesStageRules ?? false;
}
