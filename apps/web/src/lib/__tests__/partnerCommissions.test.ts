import { describe, expect, it, vi } from "vitest";
import {
    COMMISSION_RATE_BPS,
    type CommissionInvoice,
    type CommissionRow,
    isEligible,
    netBase,
    planInvoice,
    recordPartnerPayout,
    refundProblem,
    summarize,
    syncPartnerCommissions,
} from "../partnerCommissions";

const PAID_AT = new Date("2026-01-10T00:00:00Z");
const NOW = new Date("2026-03-01T00:00:00Z");

function invoice(overrides: Partial<CommissionInvoice> = {}): CommissionInvoice {
    // $99 plan: 9900 before tax, no tax.
    return { id: "inv1", type: "subscription", amount: 9900, currency: "USD", taxableValue: 9900, taxAmount: 0, refundedAmount: null, disputedAt: null, createdAt: PAID_AT, ...overrides };
}

function row(overrides: Partial<CommissionRow> = {}): CommissionRow {
    return { id: "c1", kind: "COMMISSION", amount: 3168, rateBps: COMMISSION_RATE_BPS, status: "PENDING", ...overrides };
}

describe("netBase", () => {
    it("uses the amount before tax", () => {
        // India: 11800 paid, 10000 before 18% GST.
        expect(netBase(invoice({ amount: 11800, taxableValue: 10000, taxAmount: 1800 }))).toBe(10000);
    });
    it("falls back to amount less tax when the taxable value is missing", () => {
        expect(netBase(invoice({ amount: 11800, taxableValue: null, taxAmount: 1800 }))).toBe(10000);
    });
    it("shrinks in proportion to a partial refund", () => {
        expect(netBase(invoice({ amount: 11800, taxableValue: 10000, refundedAmount: 5900 }))).toBe(5000);
    });
    it("is zero after a full refund or a dispute", () => {
        expect(netBase(invoice({ refundedAmount: 9900 }))).toBe(0);
        expect(netBase(invoice({ disputedAt: NOW }))).toBe(0);
    });
});

describe("isEligible", () => {
    it("counts subscription invoices within 12 months of the first payment, including an annual first invoice", () => {
        expect(isEligible(invoice({ amount: 99000, taxableValue: 99000 }), PAID_AT)).toBe(true);
        expect(isEligible(invoice({ createdAt: new Date("2027-01-09T23:59:59Z") }), PAID_AT)).toBe(true);
    });
    it("keeps the 12-month cutoff inside February after a 29 February first payment", () => {
        const leap = new Date("2028-02-29T00:00:00Z");
        expect(isEligible(invoice({ createdAt: new Date("2029-02-28T00:00:00Z") }), leap)).toBe(false);
        expect(isEligible(invoice({ createdAt: new Date("2029-02-27T23:59:59Z") }), leap)).toBe(true);
    });
    it("excludes the renewal 12 months on, and top-ups", () => {
        expect(isEligible(invoice({ createdAt: new Date("2027-01-10T00:00:00Z") }), PAID_AT)).toBe(false);
        expect(isEligible(invoice({ type: "topup" }), PAID_AT)).toBe(false);
    });
});

describe("planInvoice", () => {
    it("creates a 32% commission held 30 days, rounded down", () => {
        const [action] = planInvoice(invoice(), [], NOW);
        expect(action).toEqual({
            type: "create",
            kind: "COMMISSION",
            sourceKey: "inv:inv1",
            amount: 3168,
            baseAmount: 9900,
            rateBps: 3200,
            payableAt: new Date("2026-02-09T00:00:00Z"),
            status: "PENDING",
        });
        expect(planInvoice(invoice({ amount: 999, taxableValue: 999 }), [], NOW)[0]).toMatchObject({ amount: 319 });
    });
    it("does nothing when the commission is already right (re-runs add nothing)", () => {
        expect(planInvoice(invoice(), [row()], NOW)).toEqual([]);
    });
    it("creates nothing for an invoice refunded before the first run", () => {
        expect(planInvoice(invoice({ refundedAmount: 9900 }), [], NOW)).toEqual([]);
    });
    it("cancels an unpaid commission on a full refund or dispute", () => {
        expect(planInvoice(invoice({ refundedAmount: 9900 }), [row()], NOW)).toEqual([{ type: "cancel", id: "c1" }]);
        expect(planInvoice(invoice({ disputedAt: NOW }), [row()], NOW)).toEqual([{ type: "cancel", id: "c1" }]);
    });
    it("reduces an unpaid commission on a partial refund", () => {
        expect(planInvoice(invoice({ refundedAmount: 4950 }), [row()], NOW)).toEqual([{ type: "update", id: "c1", amount: 1584, baseAmount: 4950 }]);
    });
    it("keeps the rate the commission was created with", () => {
        expect(planInvoice(invoice({ refundedAmount: 4950 }), [row({ rateBps: 2000, amount: 1980 })], NOW)).toEqual([
            { type: "update", id: "c1", amount: 990, baseAmount: 4950 },
        ]);
    });
    it("leaves a cancelled commission alone", () => {
        expect(planInvoice(invoice(), [row({ status: "CANCELLED" })], NOW)).toEqual([]);
    });
    it("adds a reversal payable now when a paid-out commission is refunded", () => {
        expect(planInvoice(invoice({ refundedAmount: 9900 }), [row({ status: "PAID" })], NOW)).toEqual([
            { type: "create", kind: "REVERSAL", sourceKey: "inv:inv1:rev:0", amount: -3168, baseAmount: 0, rateBps: 3200, payableAt: NOW, status: "PENDING" },
        ]);
    });
    it("reverses only what a later partial refund adds", () => {
        const rows = [row({ status: "PAID" }), row({ id: "r1", kind: "REVERSAL", amount: -1584, status: "PAID" })];
        expect(planInvoice(invoice({ refundedAmount: 4950 }), rows, NOW)).toEqual([]);
        expect(planInvoice(invoice({ refundedAmount: 9900 }), rows, NOW)).toEqual([
            { type: "create", kind: "REVERSAL", sourceKey: "inv:inv1:rev:0", amount: -1584, baseAmount: 0, rateBps: 3200, payableAt: NOW, status: "PENDING" },
        ]);
    });
    it("adds a reversal for a dispute after payout", () => {
        expect(planInvoice(invoice({ disputedAt: NOW }), [row({ status: "PAID" })], NOW)[0]).toMatchObject({ kind: "REVERSAL", amount: -3168 });
    });
});

describe("planInvoice for a suspended partner", () => {
    it("records a new commission as cancelled, so reinstating doesn't pay it", () => {
        expect(planInvoice(invoice(), [], NOW, true)[0]).toMatchObject({ kind: "COMMISSION", amount: 3168, status: "CANCELLED" });
    });
    it("cancels an unpaid commission", () => {
        expect(planInvoice(invoice(), [row()], NOW, true)).toEqual([{ type: "cancel", id: "c1" }]);
    });
    it("still deducts a refund of commission already paid out", () => {
        expect(planInvoice(invoice({ refundedAmount: 9900 }), [row({ status: "PAID" })], NOW, true)[0]).toMatchObject({ kind: "REVERSAL", amount: -3168 });
    });
});

describe("summarize", () => {
    it("splits on hold, payable and paid per partner and currency, net of reversals", () => {
        const rows = [
            { partnerId: "p1", currency: "USD", amount: 3168, status: "PENDING", payableAt: new Date("2026-04-01") },
            { partnerId: "p1", currency: "USD", amount: 3168, status: "PENDING", payableAt: new Date("2026-02-01") },
            { partnerId: "p1", currency: "USD", amount: -1000, status: "PENDING", payableAt: NOW },
            { partnerId: "p1", currency: "USD", amount: 500, status: "PAID", payableAt: new Date("2026-01-01") },
            { partnerId: "p1", currency: "USD", amount: 999, status: "CANCELLED", payableAt: NOW },
            { partnerId: "p1", currency: "INR", amount: 3200, status: "PENDING", payableAt: NOW },
        ];
        expect(summarize(rows, NOW)).toEqual([
            { partnerId: "p1", currency: "USD", onHold: 3168, payable: 2168, paid: 500 },
            { partnerId: "p1", currency: "INR", onHold: 0, payable: 3200, paid: 0 },
        ]);
    });
});

describe("refundProblem", () => {
    it("accepts a total refunded within the invoice amount that doesn't go down", () => {
        expect(refundProblem({ amount: 9900, refundedAmount: null }, 4950)).toBeNull();
        expect(refundProblem({ amount: 9900, refundedAmount: 4950 }, 9900)).toBeNull();
    });
    it("rejects zero, fractions, more than the invoice, and a lower total", () => {
        expect(refundProblem({ amount: 9900, refundedAmount: null }, 0)).not.toBeNull();
        expect(refundProblem({ amount: 9900, refundedAmount: null }, 10.5)).not.toBeNull();
        expect(refundProblem({ amount: 9900, refundedAmount: null }, 9901)).not.toBeNull();
        expect(refundProblem({ amount: 9900, refundedAmount: 5000 }, 4000)).not.toBeNull();
    });
});

function syncDb(invoices: Array<CommissionInvoice & { teamId: string; partnerCommissions: CommissionRow[] }>, status = "approved") {
    return {
        teamReferral: { findMany: vi.fn().mockResolvedValue([{ id: "ref1", teamId: "t1", link: { partnerId: "p1", partner: { status } } }]) },
        invoice: { findMany: vi.fn().mockResolvedValue(invoices) },
        partnerCommission: { create: vi.fn().mockResolvedValue({}), updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    };
}

describe("syncPartnerCommissions", () => {
    it("accrues on eligible invoices only, from the first subscription payment", async () => {
        const db = syncDb([
            { ...invoice({ id: "a" }), teamId: "t1", partnerCommissions: [] },
            { ...invoice({ id: "b", createdAt: new Date("2026-06-10T00:00:00Z") }), teamId: "t1", partnerCommissions: [] },
            { ...invoice({ id: "c", createdAt: new Date("2027-01-10T00:00:00Z") }), teamId: "t1", partnerCommissions: [] },
        ]);
        await syncPartnerCommissions(db as never, NOW);
        expect(db.invoice.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { teamId: { in: ["t1"] }, type: "subscription" } }));
        expect(db.partnerCommission.create.mock.calls.map(([arg]) => arg.data.sourceKey)).toEqual(["inv:a", "inv:b"]);
        expect(db.partnerCommission.create.mock.calls[0][0].data).toMatchObject({ partnerId: "p1", teamReferralId: "ref1", invoiceId: "a", currency: "USD" });
    });
    it.each([
        ["one partner's referrals for their own page", "p1", { link: { partnerId: "p1" } }],
        ["every referral for the admin page", undefined, undefined],
    ])("reads %s", async (_name, partnerId, where) => {
        const db = syncDb([]);
        await syncPartnerCommissions(db as never, NOW, partnerId);
        expect(db.teamReferral.findMany.mock.calls[0][0].where).toEqual(where);
    });
    it("treats a row another run already created as done", async () => {
        const db = syncDb([{ ...invoice(), teamId: "t1", partnerCommissions: [] }]);
        db.partnerCommission.create.mockRejectedValueOnce(Object.assign(new Error("dup"), { code: "P2002" }));
        await expect(syncPartnerCommissions(db as never, NOW)).resolves.toBeUndefined();
    });
    it("rethrows other errors", async () => {
        const db = syncDb([{ ...invoice(), teamId: "t1", partnerCommissions: [] }]);
        db.partnerCommission.create.mockRejectedValueOnce(new Error("down"));
        await expect(syncPartnerCommissions(db as never, NOW)).rejects.toThrow("down");
    });
    it("stores the currency upper-cased", async () => {
        const db = syncDb([{ ...invoice({ currency: "usd" }), teamId: "t1", partnerCommissions: [] }]);
        await syncPartnerCommissions(db as never, NOW);
        expect(db.partnerCommission.create.mock.calls[0][0].data.currency).toBe("USD");
    });
    it("gives a suspended partner nothing", async () => {
        const db = syncDb([{ ...invoice(), teamId: "t1", partnerCommissions: [] }], "suspended");
        await syncPartnerCommissions(db as never, NOW);
        expect(db.partnerCommission.create.mock.calls[0][0].data.status).toBe("CANCELLED");
    });
    it("only changes commissions that haven't been paid out", async () => {
        const db = syncDb([{ ...invoice({ refundedAmount: 9900 }), teamId: "t1", partnerCommissions: [row()] }]);
        await syncPartnerCommissions(db as never, NOW);
        expect(db.partnerCommission.updateMany).toHaveBeenCalledWith({ where: { id: "c1", status: "PENDING" }, data: { status: "CANCELLED" } });
    });
});

function payoutDb(rows: Array<{ id: string; amount: number }>, updated = rows.length, status = "approved") {
    const tx = {
        partner: { findUnique: vi.fn().mockResolvedValue({ status }) },
        partnerCommission: { findMany: vi.fn().mockResolvedValue(rows), updateMany: vi.fn().mockResolvedValue({ count: updated }) },
        partnerPayout: { create: vi.fn().mockResolvedValue({ id: "po1" }) },
    };
    return { tx, db: { $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)) } };
}

describe("recordPartnerPayout", () => {
    const input = { partnerId: "p1", currency: "USD", reference: "bank ref", createdBy: "admin1" };

    it("pays the net of payable commissions and reversals, and marks them paid", async () => {
        const { tx, db } = payoutDb([{ id: "c1", amount: 3168 }, { id: "r1", amount: -1000 }]);
        await expect(recordPartnerPayout(db as never, input, NOW)).resolves.toEqual({ ok: true, payoutId: "po1", amount: 2168 });
        expect(tx.partnerCommission.findMany).toHaveBeenCalledWith(
            expect.objectContaining({ where: { partnerId: "p1", currency: "USD", status: "PENDING", payableAt: { lte: NOW } } }),
        );
        expect(tx.partnerCommission.updateMany).toHaveBeenCalledWith({ where: { id: { in: ["c1", "r1"] }, status: "PENDING" }, data: { status: "PAID", payoutId: "po1" } });
    });
    it("refuses when nothing is payable or the net is zero or below", async () => {
        for (const rows of [[], [{ id: "r1", amount: -500 }]]) {
            const { tx, db } = payoutDb(rows);
            await expect(recordPartnerPayout(db as never, input, NOW)).resolves.toMatchObject({ ok: false });
            expect(tx.partnerPayout.create).not.toHaveBeenCalled();
        }
    });
    it("refuses a suspended partner", async () => {
        const { tx, db } = payoutDb([{ id: "c1", amount: 3168 }], 1, "suspended");
        await expect(recordPartnerPayout(db as never, input, NOW)).resolves.toMatchObject({ ok: false });
        expect(tx.partnerPayout.create).not.toHaveBeenCalled();
    });
    it("fails, rolling back, if the rows changed meanwhile", async () => {
        const { db } = payoutDb([{ id: "c1", amount: 3168 }], 0);
        await expect(recordPartnerPayout(db as never, input, NOW)).rejects.toThrow("try again");
    });
});
