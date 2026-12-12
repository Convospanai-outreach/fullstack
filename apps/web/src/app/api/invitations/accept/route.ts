import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { sameEmail } from "@/lib/crm/emailMatch";
import { findValidInvitation } from "@/lib/invitations";
import { accountCanJoin } from "@/lib/teamInvites";
import { forgetUserAccess } from "@/lib/userAccess";

export async function GET(req: NextRequest) {
    const token = req.nextUrl.searchParams.get("token") || "";
    if (!token) {
        return NextResponse.json({ valid: false, error: "Invitation token is required." }, { status: 400 });
    }

    const { invitation, error } = await findValidInvitation(token);
    if (!invitation) {
        return NextResponse.json({ valid: false, error }, { status: 400 });
    }

    return NextResponse.json({
        valid: true,
        invitation: {
            email: invitation.email,
            role: invitation.role,
            teamName: invitation.team.name,
            expiresAt: invitation.expiresAt
        }
    });
}

const CLOSED = "This invitation is no longer open. Ask to be invited again.";

class Refused extends Error {}

// A signed-in account joins the team it was invited to. New accounts are handled at sign-up.
export async function POST(req: NextRequest) {
    const session = await getServerSession(authOptions);
    const userId = session?.user?.id;
    if (!userId) {
        return NextResponse.json({ error: "Sign in to accept this invitation." }, { status: 401 });
    }

    const body = await req.json().catch(() => null);
    const { invitation, error } = await findValidInvitation(typeof body?.token === "string" ? body.token : "");
    if (!invitation) {
        return NextResponse.json({ error }, { status: 400 });
    }

    const { prisma } = await import("@/lib/db");
    const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { email: true, emailVerified: true, enterpriseRole: true },
    });
    const email = invitation.email.toLowerCase();
    if (!user?.emailVerified || user.email.toLowerCase() !== email) {
        return NextResponse.json({ error: "Sign in with the email address that was invited." }, { status: 403 });
    }

    const { teamId } = invitation;
    try {
        const member = await prisma.teamMember.findFirst({ where: { teamId, userId, status: "active" }, select: { id: true } });
        if (!member) {
            await prisma.$transaction(async (tx: any) => {
                // Same lock as password onboarding, so two requests can't both apply an invitation.
                await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
                const hasOtherTeam = (await tx.teamMember.count({ where: { userId, teamId: { not: teamId } } })) > 0;
                if (!accountCanJoin(user.enterpriseRole, invitation.role, hasOtherTeam)) {
                    throw new Refused("Your account can't join with this role. Ask for a different invitation.");
                }

                const now = new Date();
                const claim = await tx.userInvitation.updateMany({
                    where: { id: invitation.id, status: "pending", expiresAt: { gt: now } },
                    data: { status: "accepted", acceptedAt: now },
                });
                // The pending member row is the seat that was checked when the invitation was sent.
                const seat = await tx.teamMember.updateMany({
                    where: { teamId, email: sameEmail(email), status: "invited" },
                    data: { userId, status: "active" },
                });
                if (!claim.count || !seat.count) throw new Refused(CLOSED);

                if (!hasOtherTeam) {
                    await tx.user.update({ where: { id: userId }, data: { enterpriseRole: invitation.role } });
                }
            });
            forgetUserAccess(userId);
        }
    } catch (e) {
        if (e instanceof Refused) return NextResponse.json({ error: e.message }, { status: 409 });
        console.error("[Invitations] Failed to accept:", e);
        return NextResponse.json({ error: "Couldn't join the team. Try again." }, { status: 500 });
    }

    const response = NextResponse.json({ joined: true, teamId });
    // Opens the joined workspace. Readable by script because the workspace switcher reads it.
    response.cookies.set("convo-workspace-id", teamId, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
    return response;
}
