// Per-seat plans. Shared by apps/api and apps/web so both count seats the same way.
// Each app runs its own queries and passes the rows in; nothing here touches the database.

/** Platform-wide switch (FeatureFlag row). Off: checkout is one seat (plan minimum still applies) and invites are not limited. */
export const PER_SEAT_SWITCH = "per_seat_billing";

export const MAX_SEATS = 1000;

const PLAN_MIN_SEATS: Record<string, number> = { ENTERPRISE: 3 };

/** The fewest seats a plan can be bought with. */
export function minSeatsFor(planName: string): number {
    return PLAN_MIN_SEATS[planName] ?? 1;
}

export const DAY_MS = 24 * 60 * 60 * 1000;

/** The TeamMember rows that can hold a seat. Select { email, status, user: { enterpriseRole } } with it. */
export const SEAT_MEMBER_STATUSES = ["active", "invited"];

export type SeatMember = { email: string; status: string; user: { enterpriseRole: string | null } | null };

/**
 * Seats a team uses: active and invited members (the owner included), except human callers.
 * A caller who hasn't accepted yet has no user, so a pending CALLER invitation for their email marks them.
 */
export function billableSeatCount(members: SeatMember[], pendingCallerEmails: string[]): number {
    const callers = new Set(pendingCallerEmails.map((e) => e.toLowerCase()));
    return members.filter((m) => {
        if (!SEAT_MEMBER_STATUSES.includes(m.status)) return false;
        if (m.user?.enterpriseRole === "CALLER") return false;
        if (m.status === "invited" && callers.has(m.email.toLowerCase())) return false;
        return true;
    }).length;
}

export type SeatSubscription = {
    status: string;
    currentPeriodEnd: Date;
    gateway: string;
    seats: number;
    plan: { name: string };
};

/** Gateways whose subscriptions are seat-limited. MANUAL (set by an admin) and free teams are not. */
const SEAT_LIMITED_GATEWAYS = new Set(["RAZORPAY", "DODO"]);

/**
 * Whether adding `adding` seats fits what the team paid for. `enforced` is false when the switch
 * is off or the team has no paid, current, seat-limited subscription; then anything fits.
 */
export function seatLimitState(params: {
    switchOn: boolean;
    subscription: SeatSubscription | null;
    used: number;
    adding: number;
    now?: Date;
}): { enforced: boolean; fits: boolean; paidSeats: number; used: number; needed: number } {
    const { switchOn, subscription, used, adding } = params;
    const now = params.now ?? new Date();
    const needed = used + adding;
    const enforced = Boolean(
        switchOn &&
        subscription &&
        subscription.status === "active" &&
        subscription.currentPeriodEnd.getTime() > now.getTime() &&
        SEAT_LIMITED_GATEWAYS.has(subscription.gateway) &&
        subscription.plan.name !== "FREE"
    );
    const paidSeats = subscription?.seats ?? 0;
    return { enforced, fits: !enforced || needed <= paidSeats, paidSeats, used, needed };
}

/**
 * The part of a per-period amount still to run until periodEnd, rounded down
 * (e.g. the price of a seat added halfway through a month is half the monthly price).
 */
export function proratedShare(amount: number, periodEnd: Date, periodDays: number, now: Date = new Date()): number {
    const remaining = Math.min(Math.max(periodEnd.getTime() - now.getTime(), 0), periodDays * DAY_MS);
    return Math.floor((amount * remaining) / (periodDays * DAY_MS));
}

/** The message a full team sees, shared so both apps word it the same way. */
export const SEATS_FULL_MESSAGE = "All paid seats are in use. Add a seat on the Billing page, then invite again. Human callers don't need a seat.";
