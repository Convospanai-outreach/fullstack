import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentContext } from "@/lib/auth";
import { handleAPIError } from "@/lib/apiResponse";
import { authorizeRole, TeamRole } from "@/lib/permissions";
import { clearOrphanedFit, rescoreIcpLeads } from "@/modules/icp-builder/service/icpFit";

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
    const { teamId, userId } = await getCurrentContext();
    if (!teamId || !userId) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    try {
        await authorizeRole(userId, teamId, TeamRole.MEMBER);
    } catch (error) {
        return handleAPIError(error);
    }

    const { id } = await params;
    const body = await req.json();
    // Never let the caller reassign a campaign's tenant or identity via mass assignment.
    const { id: _ignoredId, teamId: _ignoredTeamId, ownerId: _ignoredOwnerId, ...allowedData } = body;

    const { icpId } = allowedData;
    let previousIcpId: string | null | undefined;
    if (icpId !== undefined) {
        // A string or null only: Prisma also takes { set: id }, which would skip the ownership check.
        if (icpId !== null && typeof icpId !== "string") {
            return NextResponse.json({ error: "icpId must be a string or null" }, { status: 400 });
        }
        if (icpId !== null && !(await prisma.iCP.findFirst({ where: { id: icpId, teamId }, select: { id: true } }))) {
            return NextResponse.json({ error: "ICP not found" }, { status: 404 });
        }
        previousIcpId = (await prisma.campaign.findFirst({ where: { id, teamId }, select: { icpId: true } }))?.icpId;
    }

    const updated = await prisma.campaign.updateMany({
        where: { id, teamId },
        data: allowedData,
    });
    if (updated.count === 0) {
        return NextResponse.json({ error: "Campaign not found" }, { status: 404 });
    }

    // Stored fit scores belong to the campaign's previous ICP.
    if (icpId !== undefined && icpId !== previousIcpId) {
        if (icpId === null) await clearOrphanedFit(prisma, teamId);
        // Not awaited, as after an ICP edit: a large campaign takes longer than the request may.
        else void rescoreIcpLeads(teamId, icpId).catch((error) => console.error("[ICP] re-scoring after a campaign ICP change failed:", error));
    }

    const campaign = await prisma.campaign.findFirst({ where: { id, teamId } });
    return NextResponse.json(campaign);
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
    const { teamId, userId } = await getCurrentContext();
    if (!teamId || !userId) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    try {
        await authorizeRole(userId, teamId, TeamRole.ADMIN);
    } catch (error) {
        return handleAPIError(error);
    }

    const { id } = await params;
    const deleted = await prisma.campaign.deleteMany({ where: { id, teamId } });
    if (deleted.count === 0) {
        return NextResponse.json({ error: "Campaign not found" }, { status: 404 });
    }
    await clearOrphanedFit(prisma, teamId);
    return NextResponse.json({ ok: true });
}
