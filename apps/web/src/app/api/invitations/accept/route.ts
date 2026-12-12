import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { sameEmail } from "@/lib/crm/emailMatch";
import { findValidInvitation, hashInviteToken } from "@/lib/invitations";
import { accountCanJoin } from "@/lib/teamInvites";
import { forgetUserAccess } from "@/lib/userAccess";

// A password sign-in applies a waiting invitation by itself, so the person who follows the link back
// here may find it already used: by them.
async function alreadyJoined(token: string) {
    const userId = (await getServerSession(authOptions))?.user?.id;
    if (!userId) return null;
    const { prisma } = await import("@/lib/db");
    const invitation = await prisma.userInvitation.findUnique({
        where: { tokenHash: hashInviteToken(token) },
        select: { status: true, email: true, teamId: true, team: { select: { name: true } } },
    });
    if (invitation?.status !== "accepted") return null;
    const member = await prisma.teamMember.findFirst({
        where: { teamId: invitation.teamId, userId, status: "active", email: sameEmail(invitation.email) },
        select: { id: true },
    });
    return member ? { teamId: invitation.teamId, teamName: invitation.team.name } : null;
}

function joinedResponse(teamId: string) {
    const response = NextResponse.json({ joined: true, teamId });
    // Opens the joined workspace. Readable by script because the workspace switcher reads it.
    response.headers.append("Set-Cookie", `convo-workspace-id=${teamId}; Path=/; Max-Age=31536000; SameSite=Lax`);
    return response;
}

export async function GET(req: NextRequest) {
    const token = req.nextUrl.searchParams.get("token") || "";
    if (!token) {
        return NextResponse.json({ valid: false, error: "Invitation token is required." }, { status: 400 });
    }

    const { invitation, error } = await findValidInvitation(token);
    if (!invitation) {
        const joined = await alreadyJoined(token);
        if (joined) return NextResponse.json({ valid: false, joinedTeam: joined.teamName });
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
    const token = typeof body?.token === "string" ? body.token : "";
    const { invitation, error } = await findValidInvitation(token);
    if (!invitation) {
        const joined = await alreadyJoined(token);
        return joined ? joinedResponse(joined.teamId) : NextResponse.json({ error }, { status: 400 });
    }

    const { prisma } = await import("@/lib/db");
    const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { email: true, emailVerified: true },
    });
    const email = invitation.email.toLowerCase();
    if (user?.email.toLowerCase() !== email) {
        return NextResponse.json({ error: "Sign in with the email address that was invited." }, { status: 403 });
    }
    if (!user.emailVerified) {
        return NextResponse.json({ error: "Verify your email address, then open this link again." }, { status: 403 });
    }

    const { teamId } = invitation;
    try {
        await prisma.$transaction(async (tx: any) => {
            // Same lock as password onboarding. Everything below is read after it, because another
            // join for this account may have just changed its role or taken this seat.
            await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
            if (await tx.teamMember.findFirst({ where: { teamId, userId, status: "active" }, select: { id: true } })) return;

            const account = await tx.user.findUnique({ where: { id: userId }, select: { enterpriseRole: true } });
            const hasOtherTeam = (await tx.teamMember.count({ where: { userId, teamId: { not: teamId } } })) > 0;
            if (!account || !accountCanJoin(account.enterpriseRole, invitation.role, hasOtherTeam)) {
                throw new Refused("Your account can't join with this role. Ask for a different invitation.");
            }

            // An older link may carry a higher role than the seat now waiting.
            const latest = await tx.userInvitation.findFirst({
                where: { teamId, email: sameEmail(email), status: "pending" },
                orderBy: { createdAt: "desc" },
                select: { id: true },
            });
            if (latest?.id !== invitation.id) throw new Refused(CLOSED);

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
    } catch (e) {
        if (e instanceof Refused) return NextResponse.json({ error: e.message }, { status: 409 });
        console.error("[Invitations] Failed to accept:", e);
        return NextResponse.json({ error: "Couldn't join the team. Try again." }, { status: 500 });
    }

    return joinedResponse(teamId);
}
