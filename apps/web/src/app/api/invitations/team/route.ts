import { NextRequest, NextResponse } from "next/server";
import { getCurrentContext } from "@/lib/auth";
import { getTeamRole } from "@/lib/permissions";
import { sameEmail } from "@/lib/crm/emailMatch";
import { canInviteRole, inviteTeammates, TEAM_INVITE_ROLES } from "@/lib/teamInvites";
import type { UserRole } from "@/types/prisma-safe";

// Sign-in never applies an invitation to someone who already belongs to a team, or who has a verified
// account without a password (Google, LinkedIn). Saying yes would hold a seat for a person who can't join.
async function refuseExistingAccount(teamId: string, email: string) {
    const { prisma } = await import("@/lib/db");
    const user = await prisma.user.findFirst({
        where: { email: sameEmail(email) },
        select: { password: true, emailVerified: true, memberships: { select: { teamId: true } } },
    });
    if (!user || user.memberships.some((m: { teamId: string }) => m.teamId === teamId)) return null;
    if (!user.memberships.length && (user.password || !user.emailVerified)) return null;
    return "This person already has an account, so they can't join by invitation yet.";
}

// Someone who may not invite admins may not overwrite a pending admin invitation either.
async function refusePendingAdmin(teamId: string, email: string) {
    const { prisma } = await import("@/lib/db");
    const pendingAdmin = await prisma.teamMember.findFirst({
        where: { teamId, email: sameEmail(email), status: "invited", role: "admin" },
        select: { id: true },
    });
    return pendingAdmin ? "Only an owner can change a pending admin invitation." : null;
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
    const inviterRole = await getTeamRole(userId, teamId);
    if (!canInviteRole(inviterRole, role)) {
        return NextResponse.json({ error: "You don't have permission to invite people with this role." }, { status: 403 });
    }

    const { status, body: payload } = await inviteTeammates({
        teamId,
        actorId: userId,
        role,
        emails: Array.isArray(body.emails) ? body.emails : [],
        hideErrors: true,
        refuse: async (email) =>
            (canInviteRole(inviterRole, "ORG_ADMIN" as UserRole) ? null : await refusePendingAdmin(teamId, email))
            ?? await refuseExistingAccount(teamId, email),
    });
    return NextResponse.json(payload, { status });
}
