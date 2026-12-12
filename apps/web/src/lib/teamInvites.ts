import { prisma } from "@/lib/db";
import { AuditService } from "@/modules/audit/auditService";
import { UserRole } from "@/types/prisma-safe";
import {
    createInviteToken,
    getInviteLink,
    hashInviteToken,
    INVITE_TTL_MS,
    maybeSendInviteEmail
} from "@/lib/invitations";
import { checkSeatsAvailable, SEATS_FULL_MESSAGE } from "@/lib/teamSeats";
import { sameEmail } from "@/lib/crm/emailMatch";

// The roles a workspace owner or admin can hand out from the Team page and setup.
export const TEAM_INVITE_ROLES: UserRole[] = [UserRole.ORG_ADMIN, UserRole.SALES_USER, UserRole.VIEWER, UserRole.CALLER];

/**
 * Whether someone with this team role ("owner", "admin", "member", "viewer", or null when they
 * hold no active seat) may invite a person as `role`.
 */
export function canInviteRole(inviterRole: string | null, role: UserRole): boolean {
    // Only owners add admins. Admins may add anyone else, human callers included.
    return inviterRole === "owner" || (inviterRole === "admin" && role !== UserRole.ORG_ADMIN);
}

/**
 * Whether an existing account may join a team by invitation. An account's role applies in every team it
 * belongs to, so joining never changes it for someone who already has one; with no team, they take the
 * invited role. Platform-level roles can't join this way. A deactivated membership counts as a team: it
 * can be reactivated, and the person would return with whatever role the account has by then.
 */
export function accountCanJoin(accountRole: string, inviteRole: string, hasOtherTeam: boolean): boolean {
    const ordinary = accountRole === UserRole.SALES_USER || accountRole === UserRole.VIEWER;
    const workspaceRole = ordinary || ([
        UserRole.ORG_ADMIN, UserRole.CALLER, UserRole.SALES_MANAGER, UserRole.COMPLIANCE_OFFICER,
    ] as string[]).includes(accountRole);
    if (!hasOtherTeam) return workspaceRole;
    if (ordinary) return inviteRole !== UserRole.CALLER;
    return workspaceRole && accountRole === inviteRole;
}

class SeatTaken extends Error {}

// An invitation may create or refresh a pending seat, never change one someone already holds
// (or an owner's seat reserved for a founder).
export function isTakenSeat(member: { status: string; userId: string | null; role: string }) {
    return member.status !== "invited" || member.userId !== null || member.role === "owner";
}

// Every invitation sends a platform email, so cap how many go out. Counted over all statuses: a
// revoked invitation was still emailed. The address limit spans teams because anyone can found one.
export const TEAM_DAILY_INVITE_LIMIT = 100;
export const ADDRESS_DAILY_INVITE_LIMIT = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

// One bare mailbox: the mailer reads "a@x.com,b@y.com" or "<a@x.com>" as something else than what is stored.
const ONE_ADDRESS = /^[^\s@,;:<>()"]+@[^\s@,;:<>()"]+$/;

export async function invitesSentToday(where: { teamId: string } | { email: string }) {
    return prisma.userInvitation.count({ where: { ...where, createdAt: { gte: new Date(Date.now() - DAY_MS) } } });
}

export type InviteResult =
    | { email: string; ok: true; inviteLink: string; emailed: boolean }
    | { email: string; ok: false; error: string };

/**
 * Invites a list of addresses to one team. The caller has already checked that the actor may do this.
 * `refuse` can turn an address down before it is counted against paid seats.
 */
export async function inviteTeammates(input: {
    teamId: string;
    actorId: string;
    role: UserRole;
    emails: unknown[];
    refuse?: (email: string) => Promise<string | null>;
    /** Show a general message instead of what was thrown: for callers that aren't platform admins. */
    hideErrors?: boolean;
}): Promise<{ status: number; body: { results?: InviteResult[]; error?: string; code?: string } }> {
    const { teamId, actorId, role, refuse, hideErrors } = input;
    const emails = Array.from(new Set(
        input.emails
            .filter((value): value is string => typeof value === "string")
            .map((value) => value.trim().toLowerCase())
            .filter((value) => value.includes("@"))
    ));

    if (emails.length === 0) {
        return { status: 400, body: { error: "At least one valid email is required." } };
    }

    // A pasted list is an unusually large blast of invite emails compared to the
    // one-at-a-time admin flow - cap it so a copy-paste mistake (or abuse)
    // can't fan out into an unbounded batch of emails and DB writes.
    if (emails.length > 50) {
        return { status: 400, body: { error: "You can invite up to 50 teammates at a time." } };
    }

    const remaining = TEAM_DAILY_INVITE_LIMIT - await invitesSentToday({ teamId });
    if (emails.length > remaining) {
        return { status: 429, body: { error: `This team can send ${Math.max(0, remaining)} more invitations today.` } };
    }

    const teamRole = role === UserRole.ORG_ADMIN ? "admin" : role === UserRole.VIEWER ? "viewer" : "member";

    const refused = new Map<string, string>(
        emails.filter((email) => !ONE_ADDRESS.test(email)).map((email) => [email, "Not a single email address"])
    );
    if (refuse) {
        for (const email of emails.filter((email) => !refused.has(email))) {
            const reason = await refuse(email);
            if (reason) refused.set(email, reason);
        }
    }

    // Per-seat plans: the whole list must fit the free seats, or none is sent (callers are free).
    if (role !== UserRole.CALLER) {
        const [listed, callerInvites] = await Promise.all([
            prisma.teamMember.findMany({
                where: { teamId, email: { in: emails, mode: "insensitive" } },
                select: { email: true, status: true },
            }),
            prisma.userInvitation.findMany({
                where: { teamId, status: "pending", role: "CALLER" },
                select: { email: true },
            }),
        ]);
        // A pending caller holds no seat, so inviting them into a paid role takes a new one.
        const callers = new Set(callerInvites.map((i: { email: string }) => i.email.toLowerCase()));
        const alreadyListed = new Set(listed
            .filter((m: { email: string; status: string }) => !(m.status === "invited" && callers.has(m.email.toLowerCase())))
            .map((m: { email: string }) => m.email.toLowerCase()));
        const newSeats = emails.filter((email) => !alreadyListed.has(email) && !refused.has(email)).length;
        if (newSeats > 0) {
            const seats = await checkSeatsAvailable(teamId, newSeats);
            if (!seats.fits) {
                const free = Math.max(0, seats.paidSeats - seats.used);
                return {
                    status: 402,
                    body: {
                        error: `${SEATS_FULL_MESSAGE} Free seats: ${free}, new people in this list: ${newSeats}.`,
                        code: "SEATS_FULL",
                    },
                };
            }
        }
    }

    const results = await Promise.all(emails.map(async (email): Promise<InviteResult> => {
        try {
            const reason = refused.get(email);
            if (reason) return { email, ok: false, error: reason };
            const existingMember = await prisma.teamMember.findFirst({ where: { teamId, email: sameEmail(email) } });
            if (existingMember && isTakenSeat(existingMember)) {
                return { email, ok: false, error: "Already a member of this team" };
            }
            if (await invitesSentToday({ email }) >= ADDRESS_DAILY_INVITE_LIMIT) {
                return { email, ok: false, error: "Too many invitations to this address today" };
            }

            const token = createInviteToken();
            const inviteLink = getInviteLink(token);
            // Together, so an invitation never exists without its seat, and an earlier link (which may
            // carry a higher role) stops working.
            const invitation = await prisma.$transaction(async (tx: any) => {
                await tx.userInvitation.updateMany({
                    where: { teamId, email: sameEmail(email), status: "pending" },
                    data: { status: "revoked" }
                });
                if (existingMember) {
                    // Conditional, because the seat may have been claimed since it was read.
                    const refreshed = await tx.teamMember.updateMany({
                        where: { id: existingMember.id, status: "invited", userId: null },
                        data: { role: teamRole, status: "invited" }
                    });
                    if (!refreshed.count) throw new SeatTaken("Already a member of this team");
                } else {
                    await tx.teamMember.create({
                        data: { teamId, email, role: teamRole, status: "invited" }
                    });
                }
                return tx.userInvitation.create({
                    data: {
                        email,
                        role,
                        teamId,
                        invitedById: actorId,
                        tokenHash: hashInviteToken(token),
                        expiresAt: new Date(Date.now() + INVITE_TTL_MS)
                    }
                });
            });

            let emailed = false;
            try {
                emailed = await maybeSendInviteEmail(email, inviteLink);
            } catch (error) {
                console.error("[Invitations] Failed to email invite:", error);
            }

            await AuditService.log(teamId, actorId, "user_invited", "UserInvitation", invitation.id, {
                email,
                role,
                emailed
            });

            return { email, ok: true, inviteLink, emailed };
        } catch (error: any) {
            if (error instanceof SeatTaken) return { email, ok: false, error: error.message };
            console.error("[Invitations] Failed to create invite:", error);
            const detail = hideErrors ? "Couldn't create this invitation. Try again." : error?.message;
            return { email, ok: false, error: detail || "Failed to create invite" };
        }
    }));

    return { status: 201, body: { results } };
}
