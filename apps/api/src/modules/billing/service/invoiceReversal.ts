import { prisma } from "@/lib/db";

// Refunds and disputes the payment gateway reports for our own invoices. They write the same fields an admin records by
// hand in Superadmin, which partner commissions are worked out from (apps/web/src/lib/partnerCommissions.ts).

type Gateway = "RAZORPAY" | "DODO";

/** `total` is everything refunded on the payment so far, in the invoice's smallest currency unit. */
export async function recordInvoiceRefund(gateway: Gateway, paymentId: string, total: number) {
    // One statement, so a repeat, a late event or two at once can't lower the total or move its date.
    await prisma.$executeRaw`
        UPDATE "Invoice"
        SET "refundedAmount" = LEAST(amount, ${total}::bigint),
            "refundedAt" = NOW(),
            status = CASE WHEN ${total}::bigint >= amount THEN 'refunded' ELSE status END
        WHERE gateway = ${gateway} AND "paymentId" = ${paymentId}
          AND LEAST(amount, ${total}::bigint) > COALESCE("refundedAmount", 0)
    `;
}

/** An opened dispute ends the invoice's commission, as the admin action does. A dispute later won does not restore it. */
export async function recordInvoiceDispute(gateway: Gateway, paymentId: string) {
    await prisma.invoice.updateMany({ where: { gateway, paymentId, disputedAt: null }, data: { disputedAt: new Date() } });
}
