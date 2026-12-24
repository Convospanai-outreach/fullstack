import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getCurrentContext } from "@/lib/auth";
import { APIError, handleAPIError } from "@/lib/apiResponse";
import { journeyLeadPatch, resolveOverallState } from "@/lib/crm/journeyState";
import { authorizeRole, TeamRole } from "@/lib/permissions";
import { isLost, isWon } from "@/modules/analytics/service/analyticsService";
import { moveLeadStage, type StageMove } from "@/modules/lead-stage/leadStage";
import { LOST_NOTE_MAX, LOST_REASON_CODES, lostColumns } from "../../../../../../packages/db/leadStage";

const CHANNELS = ["EMAIL", "LINKEDIN", "WHATSAPP", "CALL"] as const;
const CHANNEL_STATUSES = ["NOT_STARTED", "CAPTURED", "DRAFTED", "CONTACTED", "REPLIED", "FOLLOW_UP", "CLOSED"] as const;

const JourneyUpdateSchema = z.object({
    channel: z.enum(CHANNELS),
    status: z.enum(CHANNEL_STATUSES),
    notes: z.string().trim().max(4000).optional(),
    title: z.string().trim().max(160).optional(),
    outcome: z.enum(["WON", "LOST", "NOT_RELEVANT"]).optional(),
    dealValue: z.number().nonnegative().optional(), // saved only with a win
    lostReason: z.enum(LOST_REASON_CODES).optional(), // saved only with a loss, as is the note
    lostNote: z.string().trim().max(LOST_NOTE_MAX).optional(),
    nextFollowUpAt: z.string().datetime().optional(),
});

function titleFor(channel: string, status: string, outcome?: string) {
    if (status === "CAPTURED") return `${channel} profile captured`;
    if (status === "DRAFTED") return `${channel} draft prepared`;
    if (status === "CONTACTED") return `${channel} outreach marked done`;
    if (status === "REPLIED") return `${channel} reply recorded`;
    if (status === "FOLLOW_UP") return `${channel} follow-up needed`;
    if (status === "CLOSED") return `${channel} closed${outcome ? `: ${outcome.toLowerCase().replaceAll("_", " ")}` : ""}`;
    return `${channel} marked ${status.toLowerCase().replaceAll("_", " ")}`;
}

async function requireLead(id: string) {
    const { teamId, userId } = await getCurrentContext();
    if (!teamId || !userId) throw new APIError("Unauthorized", 401, "UNAUTHORIZED");
    await authorizeRole(userId, teamId, TeamRole.MEMBER);

    const lead = await (prisma as any).lead.findFirst({
        where: { id, teamId },
        include: { channelStatuses: true },
    });
    if (!lead) throw new APIError("Lead not found", 404, "NOT_FOUND");
    return { lead, teamId, userId };
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const { id } = await params;
        const { lead, teamId, userId } = await requireLead(id);
        const parsed = JourneyUpdateSchema.safeParse(await req.json());
        if (!parsed.success) {
            throw new APIError("Invalid journey update", 400, "VALIDATION_ERROR");
        }

        const now = new Date();
        const payload = parsed.data;
        const next = resolveOverallState({
            currentStatus: lead.status,
            currentPipeline: lead.pipelineState,
            channel: payload.channel,
            status: payload.status,
            outcome: payload.outcome,
            channelStatuses: lead.channelStatuses || [],
        });

        const leadPatch = journeyLeadPatch(lead, next, now);
        // Also when the deal was already won, so a missing or wrong value can be put right.
        if (payload.dealValue !== undefined && payload.status === "CLOSED" && payload.outcome === "WON" && isWon(next)) {
            leadPatch.value = payload.dealValue;
        }
        // A status is only written over the value it was read as, so an opt-out saved in between is kept.
        const unchanged = leadPatch.status ? { status: lead.status } : {};
        const lost = payload.lostReason && payload.status === "CLOSED" && (payload.outcome === "LOST" || payload.outcome === "NOT_RELEVANT")
            ? { reason: payload.lostReason, note: payload.lostNote }
            : undefined;
        const closes = next.pipelineState !== (lead.pipelineState || "COLD");
        if (closes) {
            // First, so nothing says "closed" about a lead that someone else changed meanwhile.
            const { moved } = await moveLeadStage(prisma, {
                leadId: lead.id, teamId, to: next.pipelineState as StageMove["to"], cause: "PERSON", why: "closed by the team", userId, lost,
                where: unchanged, data: leadPatch,
            });
            if (!moved) throw new APIError("The lead changed meanwhile, so it was not closed. Reload the page and try again.", 409, "LEAD_CHANGED");
        } else if (lost && isLost(next) && !isWon(next)) {
            // Already lost: only the reason is added or put right. That does not date a loss that has no date.
            delete leadPatch.lostAt;
            const { count } = await prisma.lead.updateMany({
                where: { id: lead.id, teamId, status: lead.status, pipelineState: lead.pipelineState }, data: lostColumns(lost),
            });
            if (count === 0) throw new APIError("The lead changed meanwhile, so the reason was not saved. Reload the page and try again.", 409, "LEAD_CHANGED");
        }

        await (prisma as any).leadChannelStatus.upsert({
            where: { leadId_channel: { leadId: lead.id, channel: payload.channel } },
            update: { status: payload.status, lastActivityAt: now },
            create: { leadId: lead.id, channel: payload.channel, status: payload.status, lastActivityAt: now },
        });

        await (prisma as any).leadActivity.create({
            data: {
                leadId: lead.id,
                channel: payload.channel,
                type: `${payload.channel}_${payload.status}`,
                title: payload.title || titleFor(payload.channel, payload.status, payload.outcome),
                notes: payload.notes,
                metadata: {
                    source: "manual_journey_update",
                    outcome: payload.outcome || null,
                    nextFollowUpAt: payload.nextFollowUpAt || null,
                    previousStatus: lead.status || null,
                    previousPipelineState: lead.pipelineState || null,
                },
                createdBy: userId,
            },
        });

        if (!closes && Object.keys(leadPatch).length) {
            await (prisma as any).lead.updateMany({ where: { id: lead.id, teamId, ...unchanged }, data: leadPatch });
        }

        const updated = await (prisma as any).lead.findFirst({
            where: { id: lead.id, teamId },
            include: {
                campaign: true,
                channelStatuses: true,
                leadActivities: { orderBy: { createdAt: "desc" }, take: 50 },
            },
        });

        return NextResponse.json({
            success: true,
            lead: updated,
            status: updated?.status,
            pipelineState: updated?.pipelineState,
        });
    } catch (error) {
        return handleAPIError(error);
    }
}
