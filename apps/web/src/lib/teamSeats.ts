import { prisma } from "@/lib/db";
import {
    PER_SEAT_SWITCH,
    SEAT_MEMBER_STATUSES,
    SEATS_FULL_MESSAGE,
    billableSeatCount,
    seatLimitState,
} from "../../../../packages/db/teamSeats";

export { SEATS_FULL_MESSAGE };

// Same seat count as apps/api (modules/billing/service/seats.ts); both read the shared rules in packages/db.

/**
 * Whether `adding` more seat-holding members fit what the team paid for. Human callers don't hold a seat,
 * so caller invites skip this. Not enforced while the per_seat_billing switch is off.
 */
export async function checkSeatsAvailable(teamId: string, adding = 1) {
    const [flag, owner, members, callerInvites] = await Promise.all([
        prisma.featureFlag.findUnique({ where: { key: PER_SEAT_SWITCH }, select: { isEnabled: true } }),
        prisma.teamMember.findFirst({ where: { teamId, role: "owner" }, select: { userId: true } }),
        prisma.teamMember.findMany({
            where: { teamId, status: { in: SEAT_MEMBER_STATUSES } },
            select: { email: true, status: true, user: { select: { enterpriseRole: true } } },
        }),
        prisma.userInvitation.findMany({
            where: { teamId, status: "pending", role: "CALLER" },
            select: { email: true },
        }),
    ]);
    const subscription = owner?.userId
        ? await prisma.subscription.findUnique({
              where: { userId: owner.userId },
              select: { status: true, currentPeriodEnd: true, gateway: true, seats: true, plan: { select: { name: true } } },
          })
        : null;
    return seatLimitState({
        switchOn: flag?.isEnabled === true,
        subscription,
        used: billableSeatCount(members, callerInvites.map((i) => i.email)),
        adding,
    });
}
