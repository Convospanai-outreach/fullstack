import { NextRequest, NextResponse } from "next/server";
import { getCurrentContextFromRequest } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { checkTeamPermission, TeamRole } from "@/lib/permissions";
import { approvalLeadId } from "@/modules/governance/approvalContext";
import { lookUpLeadPersonality } from "@/modules/crystal-knows/service/leadPersonality";

// "Look up personality" on an approval's context capsule: asks Crystal about the lead and stores the result on the
// lead, as enrichment does. Can spend a Crystal credit, so it needs MEMBER like the standalone Crystal lookup.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    const { userId, teamId } = await getCurrentContextFromRequest(req);
    if (!userId || !teamId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!(await checkTeamPermission(userId, teamId, TeamRole.MEMBER))) {
        return NextResponse.json({ error: "Insufficient permissions" }, { status: 403 });
    }

    const approval = await prisma.approvalRequest.findFirst({
        where: { id: (await params).id, teamId },
        select: { actionType: true, entityId: true, payload: true },
    });
    const leadId = approval ? approvalLeadId(approval) : null;
    const lead = leadId
        ? await prisma.lead.findFirst({
              where: { id: leadId, teamId },
              select: { id: true, fullName: true, email: true, linkedIn: true, jobTitle: true, company: true },
          })
        : null;
    if (!lead) return NextResponse.json({ error: "No context for this approval" }, { status: 404 });
    if (!lead.fullName && !lead.email && !lead.linkedIn) {
        return NextResponse.json({ error: "This lead has no name, email or LinkedIn profile to look up." }, { status: 422 });
    }

    const result = await lookUpLeadPersonality(teamId, lead.id, {
        full_name: lead.fullName || undefined,
        email: lead.email || undefined,
        linkedin_url: lead.linkedIn || undefined,
        job_title: lead.jobTitle || undefined,
        company_name: lead.company || undefined,
    });
    switch (result.state) {
        case "not_configured":
            return NextResponse.json({ error: "Connect a Crystal Knows API key in Settings first." }, { status: 422 });
        case "error":
            return NextResponse.json({ error: "Crystal could not be reached. Try again shortly." }, { status: 502 });
        case "pending":
            return NextResponse.json({ state: "pending" }, { status: 202 });
        default:
            return NextResponse.json({ state: result.state });
    }
}
