import { describe, expect, it } from "vitest";
import {
    DAY_MS,
    billableSeatCount,
    minSeatsFor,
    proratedShare,
    seatLimitState,
} from "../../../../../../../packages/db/teamSeats";

const member = (email: string, status: string, enterpriseRole: string | null = "SALES_USER") =>
    ({ email, status, user: status === "active" ? { enterpriseRole } : null });

describe("billableSeatCount", () => {
    it("counts active and invited members, not removed ones", () => {
        expect(billableSeatCount([member("a@x.com", "active"), member("b@x.com", "invited"), member("c@x.com", "removed")], [])).toBe(2);
    });

    it("leaves out human callers, joined or still invited", () => {
        const members = [member("owner@x.com", "active"), member("caller@x.com", "active", "CALLER"), member("New.Caller@x.com", "invited")];
        expect(billableSeatCount(members, ["new.caller@x.com"])).toBe(1);
    });
});

describe("minSeatsFor", () => {
    it("is three for Enterprise and one otherwise", () => {
        expect(minSeatsFor("ENTERPRISE")).toBe(3);
        expect(minSeatsFor("PRO")).toBe(1);
        expect(minSeatsFor("GROWTH")).toBe(1);
    });
});

describe("seatLimitState", () => {
    const now = new Date("2026-12-10T00:00:00Z");
    const sub = (over: Record<string, unknown> = {}) => ({
        status: "active",
        currentPeriodEnd: new Date(now.getTime() + 10 * DAY_MS),
        gateway: "RAZORPAY",
        seats: 3,
        plan: { name: "GROWTH" },
        ...over,
    });

    it("refuses a member beyond the paid seats", () => {
        expect(seatLimitState({ switchOn: true, subscription: sub(), used: 3, adding: 1, now })).toMatchObject({ enforced: true, fits: false, needed: 4 });
        expect(seatLimitState({ switchOn: true, subscription: sub(), used: 2, adding: 1, now }).fits).toBe(true);
    });

    it("limits nothing while the switch is off", () => {
        expect(seatLimitState({ switchOn: false, subscription: sub(), used: 9, adding: 1, now })).toMatchObject({ enforced: false, fits: true });
    });

    it("limits nothing without a current paid subscription from a seat-selling gateway", () => {
        for (const subscription of [
            null,
            sub({ status: "canceled" }),
            sub({ currentPeriodEnd: new Date(now.getTime() - 1) }),
            sub({ gateway: "MANUAL" }),
            sub({ plan: { name: "FREE" } }),
        ]) {
            expect(seatLimitState({ switchOn: true, subscription, used: 9, adding: 1, now }).fits).toBe(true);
        }
    });

    it("limits Dodo subscriptions too", () => {
        expect(seatLimitState({ switchOn: true, subscription: sub({ gateway: "DODO", seats: 1 }), used: 1, adding: 1, now }).fits).toBe(false);
    });
});

describe("proratedShare", () => {
    const now = new Date("2026-12-10T00:00:00Z");

    it("charges the part of the period still to run, rounded down", () => {
        expect(proratedShare(9900, new Date(now.getTime() + 15 * DAY_MS), 30, now)).toBe(4950);
        expect(proratedShare(100, new Date(now.getTime() + 10 * DAY_MS), 30, now)).toBe(33);
    });

    it("is nothing after the period ends and never more than the full amount", () => {
        expect(proratedShare(9900, new Date(now.getTime() - DAY_MS), 30, now)).toBe(0);
        expect(proratedShare(9900, new Date(now.getTime() + 45 * DAY_MS), 30, now)).toBe(9900);
    });
});
