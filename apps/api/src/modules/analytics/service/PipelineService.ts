import { isBlockedOnChannel } from "@/lib/leadOptOut";
import { prisma } from "@/lib/db";
import { PIPELINE_LABELS } from "@/lib/crm/leadStageTransitions";
import { isOptedOutStatus } from "@/lib/leadOptOut";
import { mayMove, stagePatch } from "../../../../../../packages/db/leadStage";

// The real pipeline vocabulary, shared with the Kanban board and the lead-scoring
// auto-advance logic (both live in leadStageTransitions.ts). CLOSED_WON/CLOSED_LOST
// are a separate concept owned by the journey route's win/loss flow, not this
// manual "move stage" action, so they're intentionally excluded here.
export const PIPELINE_STAGES = ["COLD", "WARM", "HOT", "COORDINATING", "MEETING_CONFIRMED", "COMPLETED"] as const;
export type PipelineStage = (typeof PIPELINE_STAGES)[number];

/** A rejected request is a client error, not a server failure; callers map `status` to the HTTP response. */
export class PipelineRequestError extends Error {
    constructor(message: string, readonly status: 404 | 409) { super(message); }
}

// The board's names for the first three stages; the reports call them something else.
const STAGE_NAMES: Record<string, string> = { ...PIPELINE_LABELS, COLD: "Cold", WARM: "Warm", HOT: "Hot" };
const stageName = (stage: string) => STAGE_NAMES[stage] ?? stage;

function refusedMove(from: string, to: string): string {
    const allowed = PIPELINE_STAGES.filter((stage) => mayMove("PERSON", from, stage)).map(stageName);
    return [
        from === to ? `This lead is already in ${stageName(from)}.` : `This lead is in ${stageName(from)}, so it cannot move to ${stageName(to)}.`,
        allowed.length ? `You can move it to: ${allowed.join(", ")}.` : "It can no longer move on the board.",
    ].join(" ");
}

export class PipelineService {
    static async moveLead(teamId: string, leadId: string, newStage: PipelineStage, dealValue?: number, userId?: string | null) {
        if (!PIPELINE_STAGES.includes(newStage)) {
            throw new Error(`Invalid pipeline stage: ${newStage}`);
        }

        const lead = await prisma.lead.findFirst({ where: { id: leadId, teamId } });
        if (!lead) {
            throw new PipelineRequestError("Lead not found", 404);
        }

        const reopens = lead.pipelineState === "CLOSED_LOST";
        const move = stagePatch(lead, newStage, { cause: "PERSON", why: reopens ? "reopened by the team" : "moved on the board", userId });
        if (!move) {
            throw new PipelineRequestError(refusedMove(lead.pipelineState, newStage), 409);
        }

        try {
            return await prisma.lead.update({
                // Only over the stage it was read as and, when the status is written too, the status it was read as.
                where: { id: leadId, teamId, pipelineState: lead.pipelineState, ...(reopens ? { status: lead.status } : {}) },
                data: {
                    ...move,
                    ...(reopens && !isOptedOutStatus(lead.status) ? { status: "REPLIED" } : {}),
                    ...(dealValue !== undefined ? { value: dealValue } : {}),
                },
            });
        } catch (error) {
            if ((error as { code?: string })?.code !== "P2025") throw error;
            throw new PipelineRequestError("This lead was changed a moment ago. Reload the page and try again.", 409);
        }
    }

    static async getPipelineStats(teamId: string) {
        const result = await prisma.lead.aggregate({
            where: { teamId },
            _sum: { value: true },
        });
        return { totalValue: result._sum.value || 0 };
    }

    static async createTask(data: any) {
        const { teamId, userId, leadId, title, description, priority, dueDate, sequenceStepRunId } = data;
        if (leadId) {
            const lead = await prisma.lead.findFirst({ where: { id: leadId, teamId }, select: { id: true } });
            if (!lead) {
                throw new PipelineRequestError("Lead not found", 404);
            }
        }
        return prisma.task.create({
            data: {
                teamId,
                userId,
                leadId,
                title,
                description,
                priority,
                dueDate: dueDate ? new Date(dueDate) : undefined,
                sequenceStepRunId,
            },
        });
    }

    static async getTasks(teamId: string, leadId?: string, status?: string) {
        const tasks = await prisma.task.findMany({
            where: { teamId, ...(leadId ? { leadId } : {}), ...(status ? { status } : {}) },
            include: { lead: { select: { id: true, fullName: true, status: true } }, user: { select: { name: true } } },
            orderBy: { createdAt: "desc" },
            take: 200,
        });
        // Read with the list, because the person may opt out after the task was made.
        return tasks.map(({ lead, ...task }) => ({
            ...task,
            lead: lead && { id: lead.id, fullName: lead.fullName, doNotContact: isBlockedOnChannel(lead.status, "SOCIAL") },
        }));
    }
}
