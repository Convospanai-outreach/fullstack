import { NextRequest, NextResponse } from "next/server";
import { getCurrentContext } from "@/lib/auth";
import { checkTeamPermission, TeamRole } from "@/lib/permissions";
import { ApprovalService } from "@/modules/governance/ApprovalService";

export const dynamic = "force-dynamic";

async function resolveTeamId() {
    const context = await getCurrentContext();
    return context.teamId;
}

// Queues a manual follow-up for human review in the Approvals queue —
// mirrors the KPI drill-down → "Send follow-up" → Approvals → Inbox loop.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    const { prisma } = await import("@/lib/db");
    const { id } = await params;
    const context = await getCurrentContext();
    const teamId = await resolveTeamId();
    if (!context.userId || !teamId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!(await checkTeamPermission(context.userId, teamId, TeamRole.MEMBER))) {
        return NextResponse.json({ error: "Insufficient permissions" }, { status: 403 });
    }

    const lead = await prisma.lead.findFirst({ where: { id, teamId } });
    if (!lead) return NextResponse.json({ error: "Lead not found" }, { status: 404 });

    const body = await request.json().catch(() => ({}));
    const note = typeof body?.note === "string" ? body.note.slice(0, 500) : undefined;

    const approval = await ApprovalService.requestEntityApproval(
        "lead",
        lead.id,
        teamId,
        "manual_followup",
        {
            leadId: lead.id,
            leadName: lead.fullName,
            company: lead.company,
            recipient: lead.email,
            note,
            source: "dashboard_kpi_drilldown",
        },
        context.userId,
        { reason: note || `Follow-up requested for ${lead.fullName || lead.email || "lead"}` }
    );

    await prisma.leadActivity.create({
        data: {
            leadId: lead.id,
            channel: "EMAIL",
            type: "FOLLOW_UP_FLAGGED",
            title: "Follow-up queued for approval",
            notes: note,
            createdBy: context.userId,
        },
    }).catch((err) => {
        console.error("[Lead Follow-up] Failed to log activity:", err?.message || err);
    });

    return NextResponse.json({ approval });
}
