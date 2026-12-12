import { NextRequest, NextResponse } from "next/server";
import { getCurrentContext } from "@/lib/auth";
import { getTeamRole } from "@/lib/permissions";
import { sameEmail } from "@/lib/crm/emailMatch";
import { canInviteRole, inviteTeammates, TEAM_INVITE_ROLES } from "@/lib/teamInvites";
import type { UserRole } from "@/types/prisma-safe";

// Sign-in never applies an invitation to someone who already belongs to a team, so saying yes here
// would hold a seat for a person who can't join.
async function refuseExistingAccount(teamId: string, email: string) {
    const { prisma } = await import("@/lib/db");
    const user = await prisma.user.findFirst({
        where: { email: sameEmail(email) },
        select: { memberships: { select: { teamId: true } } },
    });
    if (!user?.memberships.length || user.memberships.some((m: { teamId: string }) => m.teamId === teamId)) return null;
    return "This person already has an account, so they can't join by invitation yet.";
}

// Invitations to the selected workspace, for its own owners and admins (Team page and setup).
export async function POST(req: NextRequest) {
    const { userId, teamId } = await getCurrentContext();
    if (!userId || !teamId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const body = await req.json().catch(() => null);
    const role = body?.role as UserRole;
    if (!TEAM_INVITE_ROLES.includes(role)) {
        return NextResponse.json({ error: "Invalid invitation role." }, { status: 400 });
    }
    if (!canInviteRole(await getTeamRole(userId, teamId), role)) {
        return NextResponse.json({ error: "You don't have permission to invite people with this role." }, { status: 403 });
    }

    const { status, body: payload } = await inviteTeammates({
        teamId,
        actorId: userId,
        role,
        emails: Array.isArray(body.emails) ? body.emails : [],
        refuse: (email) => refuseExistingAccount(teamId, email),
    });
    return NextResponse.json(payload, { status });
}
