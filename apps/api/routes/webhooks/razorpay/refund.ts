import { z } from "zod";
import { prisma } from "@/lib/db";
import { recordInvoiceRefund } from "@/modules/billing/service/invoiceReversal";

// Only what is used is checked, so a change elsewhere in the event can't lose a refund.
const RefundEventSchema = z.object({
    payment: z.object({
        entity: z.object({
            id: z.string().min(1),
            order_id: z.string().nullish(),
            // Everything refunded on this payment so far, not this one refund.
            amount_refunded: z.number().int().nonnegative(),
            captured: z.boolean(),
        }),
    }),
});

/**
 * refund.processed: saves how much of the payment has been refunded, on our invoice for our own subscriptions and
 * credits, or on the checkout order. Nothing is published, sent or moved.
 */
export async function applyRefund(payload: unknown) {
    const parsed = RefundEventSchema.safeParse(payload);
    if (!parsed.success) {
        // Acknowledged, because sending it again won't make it readable.
        const paymentId = (payload as { payment?: { entity?: { id?: unknown } } } | undefined)?.payment?.entity?.id;
        console.error("razorpay_webhook_invalid_refund", { paymentId, errors: z.flattenError(parsed.error) });
        return;
    }
    const payment = parsed.data.payment.entity;
    // Razorpay also refunds payments it never captured. No order was paid with one.
    if (!payment.captured) return;

    const select = { id: true, teamId: true, gatewayPaymentId: true };
    // By payment first, then by checkout. If the payment is recorded between the two, the second lookup sees it.
    const order =
        (await prisma.order.findFirst({ where: { gateway: "RAZORPAY", gatewayPaymentId: payment.id }, select })) ??
        (payment.order_id ? await prisma.order.findFirst({ where: { gateway: "RAZORPAY", gatewaySessionId: payment.order_id }, select }) : null);
    // Not a checkout order: a refund of our own billing, if we have an invoice for this payment.
    if (!order) return recordInvoiceRefund("RAZORPAY", payment.id, payment.amount_refunded);

    if (order.gatewayPaymentId !== payment.id) {
        // Money went back for an order this payment never marked paid. strict:true so a failed write answers 500 and
        // Razorpay tries again.
        const { AuditService } = await import("@/modules/audit/auditService");
        await AuditService.log(order.teamId, null, "WEBHOOK_REFUND_NOT_APPLIED", "Order", order.id,
            { paymentId: payment.id, amountRefunded: payment.amount_refunded }, null, null, true);
        return;
    }

    // One statement, so a repeat, a late event or two at once can't lower the total or count twice. updatedAt stays as it
    // is: the payments page shows it as the time of the delivery.
    const total = payment.amount_refunded;
    await prisma.$executeRaw`
        UPDATE "Order"
        SET "refundedAmount" = LEAST(amount, ${total}::bigint),
            status = CASE WHEN ${total}::bigint >= amount THEN 'REFUNDED' ELSE status END
        WHERE id = ${order.id} AND ${total}::bigint > "refundedAmount"
    `;
}
