import { NextRequest, NextResponse } from "next/server";
import { auditSuperAdmin, getSuperAdminActor } from "@/lib/superadmin/actor";
import { ADD_ONS, AddOnError, addOnState, cancelNotice, giveNotice, switchOff, type AddOn } from "@/lib/superadmin/addOns";

const ACTIONS = new Map([["notice", giveNotice], ["cancel", cancelNotice], ["switchOff", switchOff]] as const) as Map<
    string,
    (teamId: string, teamName: string, addOn: AddOn) => Promise<{ emailed: number; endsAt?: Date }>
>;

// { addOn: "aiMasking" | "edgeNode", action: "notice" | "cancel" | "switchOff" }
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    const actor = await getSuperAdminActor();
    if (!actor) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });

    const input = (await req.json().catch(() => null)) as { addOn?: unknown; action?: unknown } | null;
    const addOn = ADD_ONS.find((a) => a === input?.addOn);
    const run = ACTIONS.get(String(input?.action));
    if (!addOn || !run) return NextResponse.json({ error: "Unknown add-on or action" }, { status: 400 });

    const teamId = (await params).id;
    const { prisma } = await import("@/lib/db");
    const team = await prisma.team.findUnique({ where: { id: teamId }, select: { name: true } });
    if (!team) return NextResponse.json({ error: "Team not found" }, { status: 404 });

    const before = (await addOnState(teamId))[addOn];
    try {
        const result = await run(teamId, team.name, addOn);
        await auditSuperAdmin(actor, "TEAM_ADD_ON_ENDING", req, { teamId, addOn, action: input?.action, before, ...result });
        return NextResponse.json({ emailed: result.emailed, addOns: await addOnState(teamId) });
    } catch (error) {
        if (error instanceof AddOnError) return NextResponse.json({ error: error.message }, { status: error.status });
        throw error;
    }
}
