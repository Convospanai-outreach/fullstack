import { NextResponse } from "next/server";
import { getCurrentContext } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { forbiddenUnlessRole, TeamRole } from "@/lib/permissions";
import { createBillingPortalSession, isStripeConfigured } from "@/modules/billing/service/stripeSubscriptionGateway";

export async function POST(_req: Request) {
    try {
        const ctx = await getCurrentContext();

        if (!ctx.userId || !ctx.teamId) {
            return new NextResponse("Unauthorized", { status: 401 });
        }
        const forbidden = await forbiddenUnlessRole(ctx.userId, ctx.teamId, TeamRole.ADMIN);
        if (forbidden) return forbidden;

        const billingPage = `${process.env['NEXT_PUBLIC_APP_URL']}/billing`;

        // A Stripe subscription (outside India) is managed in Stripe's hosted portal: cancel, card, invoices.
        const owner = await prisma.teamMember.findFirst({ where: { teamId: ctx.teamId, role: "owner" }, select: { userId: true } });
        const subscription = owner?.userId
            ? await prisma.subscription.findUnique({ where: { userId: owner.userId }, select: { gateway: true, externalSubscriptionId: true } })
            : null;
        if (subscription?.gateway === "STRIPE" && subscription.externalSubscriptionId) {
            if (!isStripeConfigured) {
                return NextResponse.json({ error: "Billing management is unavailable right now. Please contact support." }, { status: 503 });
            }
            const url = await createBillingPortalSession(subscription.externalSubscriptionId, billingPage);
            return NextResponse.json({ url });
        }

        // Razorpay doesn't have a hosted customer portal; its plans do not renew on their own.
        return NextResponse.json({ url: billingPage });
    } catch (error) {
        console.error("[BILLING_PORTAL]", error);
        return new NextResponse("Internal Error", { status: 500 });
    }
}
