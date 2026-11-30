import { NextResponse } from "next/server";
import { getCurrentContext } from "@/lib/auth";

export const dynamic = "force-dynamic";

// Outreach someone logged or the app sent, per channel (same activity types the home overview counts).
const TOUCH_TYPES = ["LINKEDIN_OUTREACH_DONE", "LINKEDIN_CONTACTED", "LINKEDIN_REPLIED", "CALL_CONTACTED", "CALL_REPLIED"];
// Outreach done this week. A logged LinkedIn reply is the lead's action, not a send; a call that became a
// conversation (CALL_REPLIED) is still a call made.
const SENT_TYPES = ["LINKEDIN_OUTREACH_DONE", "LINKEDIN_CONTACTED", "CALL_CONTACTED", "CALL_REPLIED"];
// Pipeline states only move on buyer signals, so these are the reliable funnel stages.
const ENGAGED_STATES = ["WARM", "HOT", "COORDINATING", "MEETING_CONFIRMED", "COMPLETED"];
const MEETING_STATES = ["MEETING_CONFIRMED", "COMPLETED"];
const HOT_STATES = ["HOT", "COORDINATING"];

// Counts for the journey bar shown above every page: one number per funnel step, plus what
// the "next step" pick needs. Failures return 500 so the bar hides instead of showing zeros.
export async function GET() {
    try {
        const { prisma } = await import("@/lib/db");
        const { teamId } = await getCurrentContext();
        if (!teamId) return NextResponse.json({ error: "No workspace" }, { status: 404 });

        const since = new Date(Date.now() - 7 * 86400000);
        const reachedWhere = {
            teamId,
            OR: [
                { emails: { some: { status: "sent" } } },
                { whatsappMessages: { some: { direction: "OUTBOUND" } } },
                { leadActivities: { some: { type: { in: TOUCH_TYPES } } } },
            ],
        };
        const [leads, newLeads, reached, engaged, meetings, hot, emailsSent, whatsappSent, touchesLogged, mailboxes] = await Promise.all([
            prisma.lead.count({ where: { teamId } }),
            prisma.lead.count({ where: { teamId, createdAt: { gte: since } } }),
            prisma.lead.count({ where: reachedWhere }),
            prisma.lead.count({ where: { teamId, pipelineState: { in: ENGAGED_STATES } } }),
            prisma.lead.count({ where: { teamId, pipelineState: { in: MEETING_STATES } } }),
            prisma.lead.count({ where: { teamId, pipelineState: { in: HOT_STATES } } }),
            prisma.email.count({ where: { lead: { teamId }, status: "sent", createdAt: { gte: since } } }),
            prisma.whatsAppMessage.count({ where: { lead: { teamId }, direction: "OUTBOUND", createdAt: { gte: since } } }),
            prisma.leadActivity.count({ where: { lead: { teamId }, type: { in: SENT_TYPES }, createdAt: { gte: since } } }),
            prisma.connectedMailbox.count({ where: { teamId, status: "CONNECTED" } }),
        ]);

        return NextResponse.json({
            leads,
            newLeads,
            reached,
            engaged,
            meetings,
            hot,
            sentLast7Days: emailsSent + whatsappSent + touchesLogged,
            connectedMailboxes: mailboxes,
        });
    } catch (error) {
        console.error("[dashboard:journey]", error);
        return NextResponse.json({ error: "Journey counts unavailable" }, { status: 500 });
    }
}
