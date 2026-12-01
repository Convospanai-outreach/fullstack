import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentContext } from "@/lib/auth";
import { authorizeRole, TeamRole } from "@/lib/permissions";
import { prisma } from "@/lib/db";
import { computeGstExclusive } from "@/lib/gst";
import { dodo, dodoProductId } from "@/lib/dodo";
import { parseBody } from "@/lib/validation/parseBody";
import { billingService } from "@/modules/billing/service/billingService";
import { checkSeatsAvailable, getTeamSubscription, isPerSeatBillingOn } from "@/modules/billing/service/seats";
import { MONTHLY_PERIOD_DAYS, YEARLY_PERIOD_DAYS } from "@/modules/billing/service/yearlyCredits";
import { MAX_SEATS, proratedShare } from "../../../../../packages/db/teamSeats";

// Razorpay's smallest order is one rupee.
const MIN_ORDER_PAISE = 100;

// The team's seats: how many it pays for and how many it uses. Open to every member.
export async function GET() {
    const { userId, teamId } = await getCurrentContext();
    if (!userId || !teamId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const [state, subscription] = await Promise.all([checkSeatsAvailable(teamId, 0), getTeamSubscription(teamId)]);
    return NextResponse.json({
        perSeat: await isPerSeatBillingOn(),
        enforced: state.enforced,
        paidSeats: state.paidSeats,
        usedSeats: state.used,
        gateway: subscription?.gateway ?? null,
    });
}

// The new total, not a number to add: a repeated click asks for the same total and is never billed twice.
const seatsSchema = z.object({ seats: z.coerce.number().int().min(1).max(MAX_SEATS) });

// Adds seats to the team's running subscription, charged for the rest of the period.
// Dodo charges the saved card at once; Razorpay returns an order for the admin to pay.
// Removing seats isn't self-serve.
export async function POST(req: Request) {
    const { userId, teamId } = await getCurrentContext();
    if (!userId || !teamId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    await authorizeRole(userId, teamId, TeamRole.ADMIN);

    const parsed = await parseBody(req, seatsSchema);
    if (!parsed.ok) return parsed.response;
    const { seats } = parsed.data;

    try {
        if (!await isPerSeatBillingOn()) {
            return NextResponse.json({ error: "Seats aren't sold separately yet" }, { status: 400 });
        }
        const sub = await getTeamSubscription(teamId);
        const current = sub && sub.status === "active" && sub.currentPeriodEnd.getTime() > Date.now();
        if (!sub || !current || (sub.gateway !== "RAZORPAY" && sub.gateway !== "DODO")) {
            return NextResponse.json({ error: "Seats are added to a paid plan. Choose a plan first." }, { status: 400 });
        }
        if (seats <= sub.seats) {
            return NextResponse.json({ error: "To remove seats, contact support." }, { status: 400 });
        }

        if (sub.gateway === "DODO") {
            const productId = dodoProductId(sub.plan.name);
            if (!dodo || !sub.externalSubscriptionId || !productId) {
                return NextResponse.json({ error: "Seats can't be changed right now" }, { status: 503 });
            }
            // The proration payment's webhook records the new seats and their credits.
            await dodo.subscriptions.changePlan(sub.externalSubscriptionId, {
                product_id: productId,
                quantity: seats,
                proration_billing_mode: "prorated_immediately",
                on_payment_failure: "prevent_change",
            });
            return NextResponse.json({ gateway: "DODO", seats, pending: true });
        }

        const yearly = sub.billingInterval === "YEAR";
        const seatPrice = yearly ? sub.plan.yearlyPrice : sub.plan.monthlyPrice;
        if (!seatPrice || seatPrice <= 0) {
            return NextResponse.json({ error: "Seats can't be added to this plan" }, { status: 400 });
        }
        const added = seats - sub.seats;
        const base = Math.max(
            proratedShare(seatPrice * added, sub.currentPeriodEnd, yearly ? YEARLY_PERIOD_DAYS : MONTHLY_PERIOD_DAYS),
            MIN_ORDER_PAISE
        );
        const team = await prisma.team.findUnique({ where: { id: teamId }, select: { billingCountry: true, billingState: true } });
        const country = team?.billingCountry || "IN";
        const state = country === "IN" ? team?.billingState ?? undefined : undefined;
        const gst = computeGstExclusive(base, country, state);

        const order = await billingService.createOrder(gst.totalAmount, "INR", `seats_${Date.now()}`, {
            type: "seats",
            teamId,
            userId,
            planId: sub.planId,
            subscriptionId: sub.id,
            seats,
            country,
            state,
            taxableValue: gst.taxableValue,
            taxAmount: gst.taxAmount,
            taxType: gst.taxType,
            taxRate: gst.taxRate,
        });
        return NextResponse.json({
            gateway: "RAZORPAY",
            seats,
            orderId: order.id,
            amount: order.amount,
            currency: order.currency,
            key: process.env["NEXT_PUBLIC_RAZORPAY_KEY_ID"],
        });
    } catch (error) {
        console.error("[BILLING_SEATS]", error);
        return NextResponse.json({ error: "Internal Error" }, { status: 500 });
    }
}
