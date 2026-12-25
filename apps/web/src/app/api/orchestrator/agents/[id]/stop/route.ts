import { NextResponse } from "next/server";
import { getCurrentContext } from "@/lib/auth";
import { checkTeamPermission, TeamRole } from "@/lib/permissions";
import { audit } from "@/lib/governance/audit";

export const dynamic = "force-dynamic";

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
    const { id } = await params;
    const { userId, teamId } = await getCurrentContext();

    if (!userId || !teamId) {
        return new NextResponse("Unauthorized", { status: 401 });
    }
    if (!(await checkTeamPermission(userId, teamId, TeamRole.MEMBER))) {
        return NextResponse.json({ error: "Insufficient permissions" }, { status: 403 });
    }

    const { prisma } = await import("@/lib/db");

    const stopped = await prisma.agent.updateMany({
        where: { id, teamId },
        data: { status: "idle" },
    });
    if (stopped.count === 0) {
        return NextResponse.json({ error: "Agent not found" }, { status: 404 });
    }
    await prisma.activity.create({
        data: {
            type: "agent-stop",
            message: `Agent ${id} stopped`,
            agentId: id,
        },
    });

    await audit({
        actorId: userId,
        orgId: teamId,
        action: "AGENT_STOP",
        entity: "Agent",
        entityId: id,
    });

    return NextResponse.json({ ok: true });
}
