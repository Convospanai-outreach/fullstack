import { NextRequest, NextResponse } from "next/server";
import { getCurrentContext } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export async function GET(_req: NextRequest) {
    const ctx = await getCurrentContext();
    if (!ctx.userId || !ctx.teamId) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });

    const members = await prisma.teamMember.findMany({
        where: { teamId: ctx.teamId },
        include: { user: { select: { name: true, image: true } } }
    });

    return NextResponse.json({ success: true, data: members });
}

// Invitations are created by apps/web (/api/invitations/team), which emails the link sign-up needs.
export async function POST(_req: NextRequest) {
    return NextResponse.json(
        { success: false, error: "This endpoint is deprecated. Please use /api/invitations/team instead." },
        { status: 410 }
    );
}
