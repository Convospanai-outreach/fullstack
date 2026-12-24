import { NextRequest, NextResponse } from "next/server";
import { getCurrentContextFromRequest } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { CallerService } from "@/modules/caller/CallerService";
import { UserRole, ConversationState } from "@prisma/client";
import { z } from "zod";
import { internalErrorMessage } from "@/lib/internalError";
import { LOST_REASON_CODES } from "../../../../../packages/db/leadStage";

// Shared function to check caller or admin role (Enterprise RBAC)
function isAllowed(role?: string) {
    if (!role) return false;
    return (
        role === UserRole.CALLER ||
        role === UserRole.SALES_MANAGER ||
        role === UserRole.ORG_ADMIN ||
        role === UserRole.SYSTEM_ADMIN
    );
}

// Valid ConversationState values for outcome validation
const VALID_OUTCOMES = Object.values(ConversationState) as [string, ...string[]];

const CompleteActionSchema = z.object({
    action: z.literal("complete"),
    leadId: z.string().min(1),
    outcome: z.enum(VALID_OUTCOMES),
    notes: z.string().optional(),
    lostReason: z.enum(LOST_REASON_CODES).optional(), // saved only when the outcome closes the lead
});

const ClaimActionSchema = z.object({
    action: z.literal("claim"),
    leadId: z.string().min(1),
});

const CallerActionSchema = z.discriminatedUnion("action", [
    ClaimActionSchema,
    CompleteActionSchema,
]);

export async function GET(req: NextRequest) {
    const { userId, teamId } = await getCurrentContextFromRequest(req);
    const user = userId
        ? await prisma.user.findUnique({ where: { id: userId }, select: { enterpriseRole: true } })
        : null;
    if (!userId || !teamId || !user || !isAllowed(user.enterpriseRole)) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
    }

    try {
        const queue = await CallerService.getQueue(userId, teamId);
        return NextResponse.json(queue);
    } catch (error) {
        console.error("Queue fetch error:", error);
        return NextResponse.json({ error: "Internal Error" }, { status: 500 });
    }
}

export async function POST(req: NextRequest) {
    const { userId, teamId } = await getCurrentContextFromRequest(req);
    const user = userId
        ? await prisma.user.findUnique({ where: { id: userId }, select: { enterpriseRole: true } })
        : null;
    if (!userId || !teamId || !user || !isAllowed(user.enterpriseRole)) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
    }

    try {
        const body = await req.json();
        const validation = CallerActionSchema.safeParse(body);
        if (!validation.success) {
            return NextResponse.json({
                error: "Invalid request",
                details: validation.error.format()
            }, { status: 400 });
        }

        const data = validation.data;

        if (data.action === "claim") {
            const result = await CallerService.claimLead(data.leadId, userId, teamId);
            return NextResponse.json({ result });
        }

        if (data.action === "complete") {
            await CallerService.completeTask(data.leadId, userId, teamId, data.outcome as ConversationState, data.notes, data.lostReason);
            return NextResponse.json({ success: true });
        }

        return NextResponse.json({ error: "Invalid action" }, { status: 400 });

    } catch (error: any) {
        if (error.message === "LEAD_NOT_FOUND") {
            return NextResponse.json({ error: "Lead not found" }, { status: 404 });
        }
        console.error("Caller action error:", error);
        return NextResponse.json({ error: internalErrorMessage(error, "Internal Error") }, { status: 500 });
    }
}
