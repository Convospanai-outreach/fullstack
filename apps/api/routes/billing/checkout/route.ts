import { NextResponse } from "next/server";
import { getCurrentContext } from "@/lib/auth";
import { billingService } from "@/modules/billing/service/billingService";
import { authorizeRole, TeamRole } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { computeGstExclusive } from "@/lib/gst";
import { resolveBillingCurrency, resolveGateway } from "@/modules/billing/service/gatewaySelector";
import { countTeamSeats, getTeamSubscription, isPerSeatBillingOn } from "@/modules/billing/service/seats";
import { dodo, dodoProductId, isDodoConfigured } from "@/lib/dodo";
import { appUrl } from "@/lib/appUrl";
import { parseBody } from "@/lib/validation/parseBody";
import { z } from "zod";
import { MAX_SEATS, minSeatsFor } from "../../../../../packages/db/teamSeats";

// Types only - the presence/business checks below keep their existing messages.
// A non-string priceId used to crash `priceId.includes` into a 500.
const checkoutSchema = z.object({
    planId: z.string().max(64).nullish(),
    priceId: z.string().max(128).nullish(),
    country: z.string().max(64).nullish(),
    state: z.string().max(64).nullish(),
    // "year" bills 12 months at once at the plan's yearly price; a missing value means monthly.
    interval: z.enum(["month", "year"]).default("month"),
    // Seats to pay for. Never fewer than the plan minimum or the seats the team already uses.
    seats: z.coerce.number().int().min(1).max(MAX_SEATS).nullish(),
});

// Amounts are in the currency's smallest unit (e.g. cents), matching Plan.monthlyPrice.
const PRICING_TIERS: Record<string, number> = {
    // Pro Plan
    "price_1Q": 2900,
    "price_pro_monthly": 2900,
    "price_pro_yearly": 29000,
    // Enterprise / Growth
    "price_growth": 9900,
    "price_enterprise": 29900
};

const PLAN_ALIASES: Record<string, string> = {
    starter: "PRO",
    pro: "PRO",
    growth: "GROWTH",
    enterprise: "ENTERPRISE"
};

export async function POST(req: Request) {
    try {
        const { userId, teamId } = await getCurrentContext();

        if (!userId || !teamId) {
            return new NextResponse("Unauthorized", { status: 401 });
        }

        await authorizeRole(userId, teamId, TeamRole.ADMIN);

        const parsed = await parseBody(req, checkoutSchema);
        if (!parsed.ok) return parsed.response;
        const body = parsed.data;
        const { priceId, planId, state, interval } = body;
        const yearly = interval === "year";
        // Normalized so "in"/"In" is recognized as India for GST purposes, not
        // silently treated as a non-India zero-rated export.
        const country = typeof body.country === "string" ? body.country.trim().toUpperCase() : body.country;

        if (!country || typeof country !== "string") {
            return new NextResponse("Billing country is required", { status: 400 });
        }
        if (country === "IN" && (!state || typeof state !== "string")) {
            return new NextResponse("Billing state is required for India", { status: 400 });
        }

        let orderAmount = 0;
        let plan: { id: string; monthlyPrice: number; yearlyPrice: number | null; name: string } | null = null;

        // 1. Plan-based pricing (server-side lookup) - the primary path used by /pricing
        if (planId) {
            const normalized = String(planId).toLowerCase();
            const planName = PLAN_ALIASES[normalized] || normalized.toUpperCase();
            plan = await prisma.plan.findUnique({ where: { name: planName } });
            if (!plan) {
                return new NextResponse("Invalid Plan", { status: 400 });
            }
            orderAmount = plan.monthlyPrice;
        }

        // Yearly billing is only priced through a plan; the legacy price-id table has monthly amounts only.
        if (yearly && !plan) {
            return new NextResponse("Yearly billing requires a planId", { status: 400 });
        }

        // 2. Determine Amount from Price ID (legacy path)
        if (!orderAmount && priceId) {
            const tierPrice = Object.entries(PRICING_TIERS).find(([key]) => priceId.includes(key))?.[1];
            if (tierPrice) {
                orderAmount = tierPrice;
            } else {
                console.warn(`[Checkout] Unknown priceId: ${priceId}`);
            }
        }

        if (orderAmount <= 0) {
            return new NextResponse("Invalid Amount", { status: 400 });
        }

        // Persist as the team's last-known billing address; the exact value used for
        // *this* transaction is snapshotted into the order notes below so a later
        // address change never rewrites the tax treatment of an already-issued invoice.
        await prisma.team.update({
            where: { id: teamId },
            data: { billingCountry: country, billingState: country === "IN" ? state : null }
        });

        const perSeatOn = await isPerSeatBillingOn();
        const billingCurrency = resolveBillingCurrency(country);
        const gateway = resolveGateway(billingCurrency, perSeatOn && isDodoConfigured);

        // Outside India there is no gateway until Dodo checkout is on. Refused here so a non-INR
        // order can never be priced from the INR plan amounts below.
        if (!gateway) {
            return new NextResponse("Plans aren't available outside India yet", { status: 400 });
        }

        // Plans are priced per seat. With the switch off a plan is bought with its minimum seats
        // (one, or three for Enterprise); with it on, with at least the seats the team already uses.
        let seats = 1;
        if (plan) {
            const floor = minSeatsFor(plan.name);
            seats = perSeatOn
                ? Math.max(floor, body.seats ?? 0, await countTeamSeats(teamId))
                : floor;
            if (seats > MAX_SEATS) {
                return new NextResponse("Too many seats for self-serve checkout; please contact sales", { status: 400 });
            }
        }

        if (gateway === "DODO") {
            return dodoCheckout({ userId, teamId, plan, seats, yearly, country });
        }

        // Razorpay prices a yearly order from the plan's yearly INR amount (set with the monthly one in inrPricing.ts);
        // a plan without it is not sold yearly.
        if (yearly) {
            if (!plan?.yearlyPrice || plan.yearlyPrice <= 0) {
                return new NextResponse("This plan is not available with yearly billing", { status: 400 });
            }
            orderAmount = plan.yearlyPrice;
        }
        orderAmount *= seats;

        // GST is added on top of the plan price for Indian customers; the customer
        // is charged taxableValue + taxAmount, not the bare plan price.
        const gst = computeGstExclusive(orderAmount, country, country === "IN" ? state : undefined);

        const currency = billingCurrency;
        const order = await billingService.createOrder(
            gst.totalAmount,
            currency,
            `receipt_${Date.now()}`,
            {
                userId, teamId, priceId, planId: plan?.id, interval: yearly ? "year" : "month", seats, country, state: country === "IN" ? state : undefined,
                taxableValue: gst.taxableValue, taxAmount: gst.taxAmount, taxType: gst.taxType, taxRate: gst.taxRate
            }
        );

        return NextResponse.json({
            gateway: "RAZORPAY",
            seats,
            orderId: order.id,
            amount: order.amount,
            currency: order.currency,
            key: process.env['NEXT_PUBLIC_RAZORPAY_KEY_ID']
        });
    } catch (error) {
        console.error("[RAZORPAY_CHECKOUT]", error);
        return new NextResponse("Internal Error", { status: 500 });
    }
}

// Outside India: Dodo (Merchant of Record) charges the USD seat price and adds the buyer's sales tax.
// A team that already has a Dodo subscription changes it in place, so it is never billed twice.
async function dodoCheckout(params: {
    userId: string;
    teamId: string;
    plan: { id: string; name: string } | null;
    seats: number;
    yearly: boolean;
    country: string;
}) {
    const { userId, teamId, plan, seats, yearly, country } = params;
    if (!plan) {
        return new NextResponse("A planId is required", { status: 400 });
    }
    if (yearly) {
        return new NextResponse("Yearly billing isn't available outside India yet", { status: 400 });
    }
    const productId = dodoProductId(plan.name);
    if (!productId || !dodo) {
        return new NextResponse("This plan isn't available outside India yet", { status: 400 });
    }

    const current = await getTeamSubscription(teamId);
    if (current?.gateway === "DODO" && current.externalSubscriptionId && current.status === "active" && current.currentPeriodEnd.getTime() > Date.now()) {
        // The webhook (subscription.plan_changed and the proration payment) records the new plan and seats.
        await dodo.subscriptions.changePlan(current.externalSubscriptionId, {
            product_id: productId,
            quantity: seats,
            proration_billing_mode: "prorated_immediately",
            on_payment_failure: "prevent_change",
        });
        return NextResponse.json({ gateway: "DODO", changed: true, seats });
    }

    const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, name: true } });
    if (!user?.email) {
        return new NextResponse("Your account needs an email address to check out", { status: 400 });
    }
    const session = await dodo.checkoutSessions.create({
        product_cart: [{ product_id: productId, quantity: seats }],
        customer: { email: user.email, name: user.name || user.email },
        billing_address: { country: country as any },
        return_url: appUrl("/billing?checkout=done"),
        // Copied onto the subscription and every payment, so the webhook knows whom to credit.
        metadata: { teamId, userId, planId: plan.id },
    });
    if (!session.checkout_url) {
        throw new Error("Dodo returned no checkout URL");
    }
    return NextResponse.json({ gateway: "DODO", url: session.checkout_url, seats });
}
