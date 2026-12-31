import { NextResponse } from "next/server";
import { logWebhookRejected } from "@/lib/webhookRejection";
import { prisma } from "@/lib/db";
import { addCredits } from "@/lib/credits";
import { OutboxService } from "@/lib/outboxService";
import { dodo, planNameForDodoProduct } from "@/lib/dodo";
import { MONTHLY_PERIOD_DAYS } from "@/modules/billing/service/yearlyCredits";
import { proratedShare } from "../../../../../packages/db/teamSeats";
import { recordInvoiceDispute, recordInvoiceRefund } from "@/modules/billing/service/invoiceReversal";

// Dodo Payments billing webhook (plans sold outside India; Razorpay sells them in India).
// Every Dodo charge for a subscription arrives as payment.succeeded with its charge_type:
// - "new" and "renewal" start a billing month: the team gets the plan's credits for every seat and
//   the subscription runs to Dodo's next billing date;
// - "plan_change" is the prorated charge for added seats or a new plan: the added seats get the
//   rest of the month's share of credits.
// Each payment is applied once (unique CreditTransaction.paymentId and Invoice.invoiceNumber).
// The subscription.* events only keep the status in step; they never grant anything.
// refund.succeeded and dispute.opened are recorded on the payment's invoice; no credits are taken back.
export async function POST(req: Request) {
    const id = req.headers.get("webhook-id");
    const signature = req.headers.get("webhook-signature");
    const timestamp = req.headers.get("webhook-timestamp");
    if (!dodo) {
        console.error("[Dodo Webhook] DODO_PAYMENTS_API_KEY is not configured.");
        return new NextResponse("Not configured", { status: 503 });
    }
    if (!id || !signature || !timestamp) {
        logWebhookRejected(req, "dodo", "missing_signature");
        return new NextResponse("Missing Signature", { status: 400 });
    }

    const rawBody = await req.text();
    let event: any;
    try {
        event = dodo.webhooks.unwrap(rawBody, {
            headers: { "webhook-id": id, "webhook-signature": signature, "webhook-timestamp": timestamp },
        });
    } catch {
        logWebhookRejected(req, "dodo", "invalid_signature", rawBody.length);
        return new NextResponse("Invalid Signature", { status: 401 });
    }

    try {
        if (event.type === "payment.succeeded" && event.data?.subscription_id) {
            await applySubscriptionPayment(event.data);
        } else if (typeof event.type === "string" && event.type.startsWith("subscription.")) {
            await syncSubscriptionStatus(event.type, event.data);
        } else if (event.type === "refund.succeeded" && event.data?.payment_id) {
            await applyRefund(event.data.payment_id);
        } else if (event.type === "dispute.opened" && event.data?.payment_id) {
            await recordInvoiceDispute("DODO", event.data.payment_id);
        }
        return NextResponse.json({ received: true });
    } catch (error) {
        console.error("[Dodo Webhook]", error);
        return new NextResponse("Webhook Handler Failed", { status: 500 });
    }
}

type Meta = { teamId?: string; userId?: string; planId?: string };

async function applySubscriptionPayment(payment: any) {
    const paymentId: string = payment.payment_id;
    const subscriptionId: string = payment.subscription_id;

    // Cheap early exit for a retry; the unique keys below are the real guarantee.
    const [existingCredit, existingInvoice] = await Promise.all([
        prisma.creditTransaction.findFirst({ where: { paymentId } }),
        prisma.invoice.findFirst({ where: { paymentId } }),
    ]);
    if (existingCredit || existingInvoice) return;

    // Read back from Dodo, not from the payload alone: the seat count and product are the subscription's.
    const subscription = await dodo!.subscriptions.retrieve(subscriptionId);
    const local = await prisma.subscription.findFirst({
        where: { gateway: "DODO", externalSubscriptionId: subscriptionId },
        select: { id: true, userId: true, teamId: true },
    });
    const meta: Meta = { ...(subscription.metadata as Meta), ...(payment.metadata as Meta) };
    const teamId = meta.teamId ?? local?.teamId ?? null;
    const userId = meta.userId ?? local?.userId ?? null;
    const planName = planNameForDodoProduct(subscription.product_id);
    const plan = planName
        ? await prisma.plan.findUnique({ where: { name: planName } })
        : meta.planId ? await prisma.plan.findUnique({ where: { id: meta.planId } }) : null;

    if (!teamId || !userId || !plan) {
        // Paid but not attributable. Persist it so it can be fixed by hand; strict so a failed write 500s and Dodo retries.
        const { AuditService } = await import("@/modules/audit/auditService");
        await AuditService.log(teamId ?? "unknown", userId, "WEBHOOK_UNRECOGNIZED_PLAN", "Billing", paymentId,
            { subscriptionId, productId: subscription.product_id, amount: payment.total_amount, currency: payment.currency, gateway: "DODO" },
            null, null, true);
        return;
    }

    const seats = Math.max(1, subscription.quantity || 1);
    const tax = typeof payment.tax === "number" ? payment.tax : 0;
    const periodEnd = new Date(subscription.next_billing_date);
    const isChange = payment.charge_type === "plan_change";

    try {
        await prisma.$transaction(async (tx) => {
            let description: string;
            let subscriptionRowId: string;
            if (isChange) {
                const [row] = await tx.$queryRaw<{ id: string; seats: number; currentPeriodEnd: Date }[]>`
                    SELECT id, seats, "currentPeriodEnd" FROM "Subscription"
                    WHERE gateway = 'DODO' AND "externalSubscriptionId" = ${subscriptionId}
                    FOR UPDATE
                `;
                if (!row) throw new Error(`Dodo plan change for unknown subscription ${subscriptionId}`);
                const added = Math.max(0, seats - row.seats);
                description = `${plan.name} plan, ${seats} seat${seats === 1 ? "" : "s"}, change via Dodo (ID: ${paymentId})`;
                await tx.subscription.update({ where: { id: row.id }, data: { planId: plan.id, seats } });
                const credits = proratedShare(plan.creditsPerMonth * added, row.currentPeriodEnd, MONTHLY_PERIOD_DAYS);
                if (credits > 0) {
                    await addCredits(teamId, credits, description, { paymentId, orderId: subscriptionId }, "subscription", tx);
                }
                subscriptionRowId = row.id;
            } else {
                description = `${plan.name} plan subscription${seats > 1 ? `, ${seats} seats,` : ""} via Dodo (ID: ${paymentId})`;
                await addCredits(teamId, plan.creditsPerMonth * seats, description, { paymentId, orderId: subscriptionId }, "subscription", tx);
                const [row] = await tx.$queryRaw<{ id: string }[]>`
                    INSERT INTO "Subscription" (id, "userId", "planId", status, "currentPeriodEnd", gateway, "externalSubscriptionId", "billingInterval", "nextCreditGrantAt", "teamId", seats, "createdAt", "updatedAt")
                    VALUES (gen_random_uuid(), ${userId}, ${plan.id}, 'active', ${periodEnd}, 'DODO', ${subscriptionId}, 'MONTH', NULL, ${teamId}, ${seats}, NOW(), NOW())
                    ON CONFLICT ("userId") DO UPDATE SET
                        "planId" = EXCLUDED."planId",
                        status = 'active',
                        gateway = 'DODO',
                        "externalSubscriptionId" = EXCLUDED."externalSubscriptionId",
                        "currentPeriodEnd" = GREATEST("Subscription"."currentPeriodEnd", EXCLUDED."currentPeriodEnd"),
                        "billingInterval" = 'MONTH',
                        "nextCreditGrantAt" = NULL,
                        "teamId" = EXCLUDED."teamId",
                        seats = EXCLUDED.seats,
                        "updatedAt" = NOW()
                    RETURNING id
                `;
                subscriptionRowId = row!.id;
            }

            // Dodo is the Merchant of Record: it charged the buyer's sales tax and issues their tax invoice.
            await tx.invoice.create({
                data: {
                    invoiceNumber: `INV-${paymentId}`,
                    teamId,
                    userId,
                    subscriptionId: subscriptionRowId,
                    type: isChange ? "seats" : "subscription",
                    description,
                    amount: payment.total_amount,
                    currency: String(payment.currency).toUpperCase(),
                    gateway: "DODO",
                    paymentId,
                    taxableValue: payment.total_amount - tax,
                    taxAmount: tax,
                    // Not Indian GST: Dodo's tax invoice to the buyer carries the sales tax. NONE keeps our PDF from showing it as GST.
                    taxType: "NONE",
                    billingCountry: payment.billing?.country ?? null,
                    status: "paid",
                },
            });

            await OutboxService.publishEvent({
                teamId,
                eventType: "PAYMENT_CAPTURED",
                aggregateType: "Subscription",
                aggregateId: subscriptionRowId,
                payload: { type: isChange ? "seats" : "subscription", planId: plan.id, seats, paymentId, userId, gateway: "DODO" },
                idempotencyKey: `dodo_payment_${paymentId}`,
            }, tx);
        });
    } catch (error: any) {
        // A unique clash means an earlier delivery already applied this payment.
        if (error?.code !== "P2002") throw error;
    }
}

// The event carries one refund's amount, so the payment's total is read back from Dodo. A full refund may state no
// amount; it counts as the largest the column holds, which the write caps at the invoice amount.
async function applyRefund(paymentId: string) {
    // Short and capped: a failure answers 500 and Dodo, which limits its own attempts, sends the event again.
    const payment = await dodo!.payments.retrieve(paymentId, { timeout: 10_000, maxRetries: 1 });
    let total = 0;
    for (const refund of payment.refunds) {
        if (refund.status !== "succeeded") continue;
        if (typeof refund.amount === "number") total += refund.amount;
        else if (!refund.is_partial) total = 2_147_483_647;
    }
    if (total > 0) await recordInvoiceRefund("DODO", paymentId, Math.min(total, 2_147_483_647));
}

// Ended subscriptions stop at once; one on hold (a failed renewal) or cancelled at period end keeps
// the time already paid for and lapses at currentPeriodEnd, since no renewal payment extends it.
// Seats only go down here (e.g. lowered in Dodo's customer portal); added seats arrive with their payment.
async function syncSubscriptionStatus(type: string, data: any) {
    const subscriptionId = data?.subscription_id;
    if (!subscriptionId) return;
    const row = await prisma.subscription.findFirst({
        where: { gateway: "DODO", externalSubscriptionId: subscriptionId },
        select: { id: true, seats: true },
    });
    if (!row) return;

    const update: { status?: string; seats?: number } = {};
    if (type === "subscription.expired" || type === "subscription.failed") update.status = "canceled";
    if (type === "subscription.cancelled" && data.status === "cancelled" && !data.cancel_at_next_billing_date) {
        update.status = "canceled";
    }
    if (typeof data.quantity === "number" && data.quantity >= 1 && data.quantity < row.seats) {
        update.seats = data.quantity;
    }
    if (Object.keys(update).length > 0) {
        await prisma.subscription.update({ where: { id: row.id }, data: update });
    }
}
