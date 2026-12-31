import type { prisma } from "@/lib/db";

type PrismaClient = typeof prisma;

// Partner commissions (AFF-02). A referred workspace's paid subscription invoices earn its partner
// 32% of the amount before tax, for invoices paid within 12 months of the workspace's first
// subscription payment (an annual plan's first invoice counts in full; its renewal does not).
// Each commission is held 30 days. Refunds and disputes are recorded on the invoice by the gateway webhooks, or by an admin:
// - before the commission is paid out, it shrinks in proportion, or is cancelled;
// - after it is paid out, a negative REVERSAL row comes off the partner's next payout.
// A suspended partner earns nothing: unpaid commissions are cancelled, payments made while suspended
// are recorded as cancelled (so reinstating doesn't pay them back), and no payout can be recorded.
// Reversals for refunds of commission already paid out still apply.
// Payouts are recorded by an admin after paying outside the app. Nothing here moves money.
// Amounts are in the currency's smallest unit and never converted between currencies.

export const COMMISSION_RATE_BPS = 3200;
export const COMMISSION_MONTHS = 12;
export const COMMISSION_HOLD_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface CommissionInvoice {
    id: string;
    type: string;
    amount: number;
    currency: string;
    taxableValue: number | null;
    taxAmount: number | null;
    refundedAmount: number | null;
    disputedAt: Date | null;
    createdAt: Date;
}

export interface CommissionRow {
    id: string;
    kind: string; // COMMISSION | REVERSAL
    amount: number;
    rateBps: number;
    status: string; // PENDING | PAID | CANCELLED
}

export type CommissionAction =
    | {
          type: "create";
          kind: "COMMISSION" | "REVERSAL";
          sourceKey: string;
          amount: number;
          baseAmount: number;
          rateBps: number;
          payableAt: Date;
          status: "PENDING" | "CANCELLED";
      }
    | { type: "update"; id: string; amount: number; baseAmount: number }
    | { type: "cancel"; id: string };

// Same day N months later, kept inside the target month (29 Feb + 12 months is 28 Feb, not 1 Mar).
export function addMonths(date: Date, months: number): Date {
    const next = new Date(date.getTime());
    next.setUTCDate(1);
    next.setUTCMonth(next.getUTCMonth() + months);
    const lastDay = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
    next.setUTCDate(Math.min(date.getUTCDate(), lastDay));
    return next;
}

/** Only subscription invoices paid strictly within 12 months of the workspace's first one earn commission. */
export function isEligible(invoice: CommissionInvoice, firstPaidAt: Date): boolean {
    return invoice.type === "subscription" && invoice.createdAt < addMonths(firstPaidAt, COMMISSION_MONTHS);
}

/** Amount before tax, less the refunded share; 0 once disputed. */
export function netBase(invoice: CommissionInvoice): number {
    if (invoice.disputedAt || invoice.amount <= 0) return 0;
    const beforeTax = invoice.taxableValue ?? invoice.amount - (invoice.taxAmount ?? 0);
    const refunded = Math.min(Math.max(invoice.refundedAmount ?? 0, 0), invoice.amount);
    return Math.floor((beforeTax * (invoice.amount - refunded)) / invoice.amount);
}

export function commissionFor(base: number, rateBps: number): number {
    return Math.floor((base * rateBps) / 10000);
}

// What to change for one invoice, given the rows it already has. Pure, so every case is unit-tested.
export function planInvoice(invoice: CommissionInvoice, rows: CommissionRow[], now: Date, suspended = false): CommissionAction[] {
    const commission = rows.find((row) => row.kind === "COMMISSION");
    const rateBps = commission?.rateBps ?? COMMISSION_RATE_BPS;
    const base = netBase(invoice);
    const target = commissionFor(base, rateBps);

    if (!commission) {
        if (target <= 0) return [];
        const payableAt = new Date(invoice.createdAt.getTime() + COMMISSION_HOLD_DAYS * DAY_MS);
        const status = suspended ? "CANCELLED" : "PENDING";
        return [{ type: "create", kind: "COMMISSION", sourceKey: `inv:${invoice.id}`, amount: target, baseAmount: base, rateBps, payableAt, status }];
    }
    if (commission.status === "CANCELLED") return [];
    if (commission.status === "PENDING") {
        // Not paid out yet: adjust in place.
        if (target <= 0 || suspended) return [{ type: "cancel", id: commission.id }];
        return target === commission.amount ? [] : [{ type: "update", id: commission.id, amount: target, baseAmount: base }];
    }
    // Paid out: take back what a later refund or dispute removed, payable at once.
    const standing = rows.filter((row) => row.status !== "CANCELLED").reduce((sum, row) => sum + row.amount, 0);
    const delta = target - standing;
    if (delta >= 0) return [];
    return [
        { type: "create", kind: "REVERSAL", sourceKey: `inv:${invoice.id}:rev:${target}`, amount: delta, baseAmount: base, rateBps, payableAt: now, status: "PENDING" },
    ];
}

export interface Balance {
    partnerId: string;
    currency: string;
    onHold: number;
    payable: number;
    paid: number;
}

export function summarize(rows: { partnerId: string; currency: string; amount: number; status: string; payableAt: Date }[], now: Date): Balance[] {
    const byKey = new Map<string, Balance>();
    for (const row of rows) {
        if (row.status === "CANCELLED") continue;
        const key = `${row.partnerId}:${row.currency}`;
        const balance = byKey.get(key) ?? { partnerId: row.partnerId, currency: row.currency, onHold: 0, payable: 0, paid: 0 };
        if (row.status === "PAID") balance.paid += row.amount;
        else if (row.payableAt <= now) balance.payable += row.amount;
        else balance.onHold += row.amount;
        byKey.set(key, balance);
    }
    return [...byKey.values()];
}

/** Why a refund amount can't be recorded, or null. The amount is the invoice's total refunded so far. */
export function refundProblem(invoice: { amount: number; refundedAmount: number | null }, refundedAmount: number): string | null {
    if (!Number.isInteger(refundedAmount) || refundedAmount <= 0) return "Enter the refunded amount in the smallest currency unit.";
    if (refundedAmount > invoice.amount) return "The refund can't be more than the invoice amount.";
    if (refundedAmount < (invoice.refundedAmount ?? 0)) return "Enter the total refunded so far; it can't go down.";
    return null;
}

type Db = Pick<PrismaClient, "teamReferral" | "invoice" | "partnerCommission">;

const INVOICE_SELECT = {
    id: true,
    teamId: true,
    type: true,
    amount: true,
    currency: true,
    taxableValue: true,
    taxAmount: true,
    refundedAmount: true,
    disputedAt: true,
    createdAt: true,
    partnerCommissions: { select: { id: true, kind: true, amount: true, rateBps: true, status: true } },
} as const;

// Brings the ledger up to date with every referred workspace's invoices. Safe to run any number of
// times, including twice at once: each row has a unique sourceKey, and changes only touch rows that
// haven't been paid out.
export async function syncPartnerCommissions(prisma: Db, now = new Date(), partnerId?: string): Promise<void> {
    const referrals = await prisma.teamReferral.findMany({
        ...(partnerId ? { where: { link: { partnerId } } } : {}),
        select: { id: true, teamId: true, link: { select: { partnerId: true, partner: { select: { status: true } } } } },
    });
    if (referrals.length === 0) return;
    const invoices = await prisma.invoice.findMany({
        where: { teamId: { in: referrals.map((r) => r.teamId) }, type: "subscription" },
        orderBy: { createdAt: "asc" },
        select: INVOICE_SELECT,
    });

    for (const referral of referrals) {
        const teamInvoices = invoices.filter((invoice) => invoice.teamId === referral.teamId);
        const firstPaidAt = teamInvoices[0]?.createdAt;
        if (!firstPaidAt) continue;
        for (const invoice of teamInvoices) {
            if (!isEligible(invoice, firstPaidAt)) continue;
            const suspended = referral.link.partner.status === "suspended";
            for (const action of planInvoice(invoice, invoice.partnerCommissions, now, suspended)) {
                if (action.type === "create") {
                    try {
                        await prisma.partnerCommission.create({
                            data: {
                                sourceKey: action.sourceKey,
                                partnerId: referral.link.partnerId,
                                teamReferralId: referral.id,
                                invoiceId: invoice.id,
                                kind: action.kind,
                                amount: action.amount,
                                currency: invoice.currency.toUpperCase(),
                                baseAmount: action.baseAmount,
                                rateBps: action.rateBps,
                                payableAt: action.payableAt,
                                status: action.status,
                            },
                        });
                    } catch (error) {
                        // Another run created the same row first.
                        if ((error as { code?: string }).code !== "P2002") throw error;
                    }
                } else if (action.type === "update") {
                    await prisma.partnerCommission.updateMany({
                        where: { id: action.id, status: "PENDING" },
                        data: { amount: action.amount, baseAmount: action.baseAmount },
                    });
                } else {
                    await prisma.partnerCommission.updateMany({ where: { id: action.id, status: "PENDING" }, data: { status: "CANCELLED" } });
                }
            }
        }
    }
}

// Records a payout of everything payable for one partner in one currency, including reversals.
// Refuses for a suspended partner, and when nothing is owed (the net is zero or below; a negative balance carries over).
export async function recordPartnerPayout(
    prisma: Pick<PrismaClient, "$transaction">,
    input: { partnerId: string; currency: string; reference: string | null; createdBy: string },
    now = new Date(),
): Promise<{ ok: true; payoutId: string; amount: number } | { ok: false; error: string }> {
    return prisma.$transaction(
        async (tx) => {
            const partner = await tx.partner.findUnique({ where: { id: input.partnerId }, select: { status: true } });
            if (!partner) return { ok: false as const, error: "Partner not found." };
            if (partner.status === "suspended") return { ok: false as const, error: "This partner is suspended; suspended partners aren't paid commission." };
            const rows = await tx.partnerCommission.findMany({
                where: { partnerId: input.partnerId, currency: input.currency, status: "PENDING", payableAt: { lte: now } },
                select: { id: true, amount: true },
            });
            const amount = rows.reduce((sum, row) => sum + row.amount, 0);
            if (rows.length === 0 || amount <= 0) return { ok: false as const, error: "Nothing is payable to this partner in this currency." };
            const payout = await tx.partnerPayout.create({
                data: { partnerId: input.partnerId, currency: input.currency, amount, reference: input.reference, createdBy: input.createdBy, paidAt: now },
            });
            const { count } = await tx.partnerCommission.updateMany({
                where: { id: { in: rows.map((row) => row.id) }, status: "PENDING" },
                data: { status: "PAID", payoutId: payout.id },
            });
            if (count !== rows.length) throw new Error("Commissions changed while recording the payout; try again.");
            return { ok: true as const, payoutId: payout.id, amount };
        },
        { isolationLevel: "Serializable" },
    );
}
