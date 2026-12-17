import { NextResponse } from "next/server";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getCurrentContext } from "@/lib/auth";
import { handleAPIError } from "@/lib/apiResponse";
import { authorizeRole, TeamRole } from "@/lib/permissions";
import { parseBody } from "@/lib/validation/parseBody";
import { clearOrphanedFit, rescoreIcpLeads } from "@/modules/icp-builder/service/icpFit";

// Editable fields only; unknown keys are dropped. Status and draft mode change through PATCH /campaigns/:id.
const patchSchema = z.object({
    name: z.string().min(1).max(200).optional(),
    description: z.string().max(1000).nullable().optional(),
    icpId: z.string().min(1).nullable().optional(),
});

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
    const parsed = await parseBody(req, patchSchema);
    if (!parsed.ok) return parsed.response;
    const { name, description, icpId } = parsed.data;
    const data: Prisma.CampaignUncheckedUpdateManyInput = {};
    if (name !== undefined) data.name = name;
    if (description !== undefined) data.description = description;
    if (icpId !== undefined) data.icpId = icpId;
    if (Object.keys(data).length === 0) {
        return NextResponse.json({ error: "No valid update fields provided" }, { status: 400 });
    }

    if (icpId && !(await prisma.iCP.findFirst({ where: { id: icpId, teamId }, select: { id: true } }))) {
        return NextResponse.json({ error: "ICP not found" }, { status: 404 });
    }

    const updated = await prisma.campaign.updateMany({
        where: { id, teamId },
        data,
    });
    if (updated.count === 0) {
        return NextResponse.json({ error: "Campaign not found" }, { status: 404 });
    }

    // Refit whenever icpId is sent, changed or not: the row is already saved, so resending it retries a failed refit.
    if (icpId !== undefined) {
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
