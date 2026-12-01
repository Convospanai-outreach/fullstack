import { prisma } from "@/lib/db";
import { isDodoConfigured } from "@/lib/dodo";
import {
    PER_SEAT_SWITCH,
    SEAT_MEMBER_STATUSES,
    billableSeatCount,
    seatLimitState,
} from "../../../../../../packages/db/teamSeats";

export async function isPerSeatBillingOn(): Promise<boolean> {
    const row = await prisma.featureFlag.findUnique({ where: { key: PER_SEAT_SWITCH }, select: { isEnabled: true } });
    return row?.isEnabled === true;
}

/** Dodo sells the plans outside India once the per-seat switch is on and its keys are set. */
export async function isDodoCheckoutOn(): Promise<boolean> {
    return isDodoConfigured && await isPerSeatBillingOn();
}

/** Seats the team uses now (see billableSeatCount). */
export async function countTeamSeats(teamId: string): Promise<number> {
    const [members, callerInvites] = await Promise.all([
        prisma.teamMember.findMany({
            where: { teamId, status: { in: SEAT_MEMBER_STATUSES } },
            select: { email: true, status: true, user: { select: { enterpriseRole: true } } },
        }),
        prisma.userInvitation.findMany({
            where: { teamId, status: "pending", role: "CALLER" },
            select: { email: true },
        }),
    ]);
    return billableSeatCount(members, callerInvites.map((i) => i.email));
}

/** The team's subscription. Subscriptions belong to the team owner's user (Subscription.userId is unique). */
export async function getTeamSubscription(teamId: string) {
    const owner = await prisma.teamMember.findFirst({
        where: { teamId, role: "owner" },
        select: { userId: true },
    });
    if (!owner?.userId) return null;
    return prisma.subscription.findUnique({
        where: { userId: owner.userId },
        include: { plan: true },
    });
}

/** Whether `adding` more seat-holding members fit what the team paid for. */
export async function checkSeatsAvailable(teamId: string, adding = 1) {
    const [switchOn, subscription, used] = await Promise.all([
        isPerSeatBillingOn(),
        getTeamSubscription(teamId),
        countTeamSeats(teamId),
    ]);
    return seatLimitState({ switchOn, subscription, used, adding });
}
