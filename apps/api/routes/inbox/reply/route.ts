import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentContextFromRequest } from "@/lib/auth";
import { JobQueue } from "@/lib/queue";
import { forbiddenUnlessRole, TeamRole } from "@/lib/permissions";

export async function POST(req: NextRequest) {
    const { userId, teamId } = await getCurrentContextFromRequest(req);
    if (!userId || !teamId) return new NextResponse("Unauthorized", { status: 401 });
    const forbidden = await forbiddenUnlessRole(userId, teamId, TeamRole.MEMBER);
    if (forbidden) return forbidden;
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { name: true } });

    try {
        const { leadId, content, platform } = await req.json();

        if (!leadId || !content) {
            return new NextResponse("Missing fields", { status: 400 });
        }
        if (typeof content !== "string" || !content.trim()) {
            return new NextResponse("Invalid content", { status: 400 });
        }
        if (content.length > 2200) {
            return NextResponse.json({ error: "Message exceeds 2200 characters", action: "block" }, { status: 400 });
        }
        // This route only records the message (and queues LinkedIn). Instagram/Facebook replies
        // must go through /inbox/replies/:id/reply, which actually sends them.
        if (platform === "INSTAGRAM" || platform === "FACEBOOK") {
            return NextResponse.json({ error: "Reply to Instagram and Facebook messages from the inbox thread" }, { status: 400 });
        }

        // GUARDRAIL CHECK
        const { guardrailService } = await import("@/modules/governance/service/guardrailService");
        const validation = await guardrailService.evaluate(teamId, content);

        if (!validation.isSafe) {
            const reason = validation.violations[0]?.reason || "Content blocked by guardrails";
            console.warn(`[Guardrail] Blocked message: ${reason}`);
            return NextResponse.json({ error: reason, action: "block" }, { status: 403 });
        }

        const lead = await prisma.lead.findFirst({ where: { id: leadId, teamId } });
        if (!lead) {
            return new NextResponse("Lead not found", { status: 404 });
        }

        // 1. Save Message to DB
        const message = await prisma.message.create({
            data: {
                leadId,
                content,
                direction: "OUTBOUND",
                platform: platform || "LINKEDIN",
                sender: user?.name || "Me",
                isRead: true
            }
        });

        // 2. Queue Job to actually send it via Browser/Email
        if (platform === "LINKEDIN") {
            if (lead.linkedIn) {
                await JobQueue.enqueue("LINKEDIN_ACTION", {
                    action: "SEND_MESSAGE", // We need to implement this in handler
                    profileUrl: lead.linkedIn,
                    message: content,
                    userId
                }, { teamId });
            }
        }

        return NextResponse.json(message);
    } catch (error) {
        console.error("Reply Error:", error);
        return new NextResponse("Failed to send reply", { status: 500 });
    }
}
