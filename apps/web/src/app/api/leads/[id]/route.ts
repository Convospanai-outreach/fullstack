import { NextResponse } from "next/server";
import { getCurrentContext } from "@/lib/auth";
import { linkedInForStorage } from "@/lib/crm/linkedin";
import { leadFitView } from "@/lib/icpScoring";
import { internalErrorMessage } from "@/lib/internalError";
import { checkTeamPermission, TeamRole } from "@/lib/permissions";
import { consentChannels } from "@/modules/governance/consentChannels";

export async function GET(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { prisma } = await import("@/lib/db");
        const { userId, teamId } = await getCurrentContext();
        if (!userId || !teamId) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        const { id } = await params;
        if (!id || id === "undefined" || id === "null" || id === "new") {
            return NextResponse.json({ error: "Invalid lead ID" }, { status: 400 });
        }

        const lead = await prisma.lead.findFirst({
            where: { id, teamId },
            include: {
                campaign: { select: { id: true, name: true, status: true, icpId: true } },
                emails: { orderBy: { createdAt: "desc" }, take: 10 },
                consentLedger: { select: { channel: true, status: true, purpose: true, grantedAt: true } },
            },
        });

        if (!lead) {
            return NextResponse.json({ error: "Lead not found" }, { status: 404 });
        }

        // The page shows consent per channel (read-only); the raw ledger rows stay on the server.
        const { consentLedger, ...rest } = lead;
        const icp = lead.campaign?.icpId
            ? await prisma.iCP.findFirst({ where: { id: lead.campaign.icpId, teamId }, select: { name: true, criteria: true } })
            : null;
        return NextResponse.json({ ...rest, consentChannels: consentChannels(consentLedger), icpFitView: leadFitView(icp, lead) });
    } catch (error: any) {
        console.error("GET /api/leads/[id] error:", error);
        return NextResponse.json({ error: internalErrorMessage(error, "Internal Server Error") }, { status: 500 });
    }
}

export async function PATCH(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { prisma } = await import("@/lib/db");
        const { userId, teamId } = await getCurrentContext();
        if (!userId || !teamId) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }
        if (!(await checkTeamPermission(userId, teamId, TeamRole.MEMBER))) {
            return NextResponse.json({ error: "Insufficient permissions" }, { status: 403 });
        }

        const { id } = await params;
        if (!id || id === "undefined" || id === "null" || id === "new") {
            return NextResponse.json({ error: "Invalid lead ID" }, { status: 400 });
        }

        const body = await request.json();
        // campaignId is deliberately excluded - it must not be reassignable via a
        // direct PATCH with no ownership check (see the identical policy/comment in
        // apps/api/routes/leads/[id]/route.ts's ALLOWED_PATCH_FIELDS).
        const { fullName, email, linkedIn, company, status } = body;

        const updated = await prisma.lead.updateMany({
            where: { id, teamId },
            data: {
                ...(fullName !== undefined && { fullName }),
                ...(email !== undefined && { email }),
                ...(linkedIn !== undefined && { linkedIn: linkedInForStorage(linkedIn) }),
                ...(company !== undefined && { company }),
                ...(status !== undefined && { status }),
            },
        });

        if (updated.count === 0) {
            return NextResponse.json({ error: "Lead not found or unauthorized" }, { status: 404 });
        }

        const lead = await prisma.lead.findUnique({ where: { id } });
        return NextResponse.json(lead);
    } catch (error: any) {
        console.error("PATCH /api/leads/[id] error:", error);
        return NextResponse.json({ error: internalErrorMessage(error, "Internal Server Error") }, { status: 500 });
    }
}

export async function DELETE(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { userId, teamId } = await getCurrentContext();
        if (!userId || !teamId) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }
        if (!(await checkTeamPermission(userId, teamId, TeamRole.MEMBER))) {
            return NextResponse.json({ error: "Insufficient permissions" }, { status: 403 });
        }

        const { id } = await params;
        if (!id || id === "undefined" || id === "null" || id === "new") {
            return NextResponse.json({ error: "Invalid lead ID" }, { status: 400 });
        }

        const { deleteLeads } = await import("@/lib/crm/deleteLeads");
        const deleted = await deleteLeads(teamId, [id]);

        if (deleted.count === 0) {
            return NextResponse.json({ error: "Lead not found or unauthorized" }, { status: 404 });
        }

        return NextResponse.json({ success: true });
    } catch (error: any) {
        console.error("DELETE /api/leads/[id] error:", error);
        if (error?.code === "OPTED_OUT_WITHOUT_EMAIL") {
            return NextResponse.json({ error: error.message }, { status: 409 });
        }
        return NextResponse.json({ error: internalErrorMessage(error, "Internal Server Error") }, { status: 500 });
    }
}
