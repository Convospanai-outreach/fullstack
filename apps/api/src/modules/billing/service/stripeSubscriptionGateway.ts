import { stripe, isStripeConfigured } from "@/lib/stripe";

export { isStripeConfigured };

// Platform-level subscription checkout: charges the platform's own Stripe account
// directly (no `stripeAccount` header), unlike the Connect flow in
// modules/checkout/gateways/stripeConnect.ts which charges a connected seller.
export async function createSubscriptionCheckoutSession(params: {
    stripePriceId: string;
    teamId: string;
    userId: string;
    planId: string;
    /** "year" for a yearly subscription; the webhook reads it back to size the period and credit monthly. */
    interval?: "month" | "year";
    customerEmail?: string;
    successUrl: string;
    cancelUrl: string;
}): Promise<{ url: string; sessionId: string }> {
    if (!stripe) throw new Error("Stripe is not configured");

    const session = await stripe.checkout.sessions.create({
        mode: "subscription",
        line_items: [{ price: params.stripePriceId, quantity: 1 }],
        customer_email: params.customerEmail,
        client_reference_id: params.teamId,
        metadata: { teamId: params.teamId, userId: params.userId, planId: params.planId, interval: params.interval ?? "month" },
        subscription_data: {
            metadata: { teamId: params.teamId, userId: params.userId, planId: params.planId, interval: params.interval ?? "month" },
        },
        success_url: params.successUrl,
        cancel_url: params.cancelUrl,
    });

    if (!session.url) throw new Error("Stripe did not return a checkout URL");
    return { url: session.url, sessionId: session.id };
}

// Stripe's hosted customer portal (cancel, change card, invoices) for the customer behind a subscription.
// The portal itself is configured in the Stripe dashboard (Settings > Billing > Customer portal).
export async function createBillingPortalSession(subscriptionId: string, returnUrl: string): Promise<string> {
    if (!stripe) throw new Error("Stripe is not configured");
    const subscription = await stripe.subscriptions.retrieve(subscriptionId);
    const customer = typeof subscription.customer === "string" ? subscription.customer : subscription.customer.id;
    const session = await stripe.billingPortal.sessions.create({ customer, return_url: returnUrl });
    return session.url;
}

export function verifyStripeBillingWebhook(rawBody: string, signature: string) {
    if (!stripe) throw new Error("Stripe is not configured");
    const secret = process.env["STRIPE_BILLING_WEBHOOK_SECRET"];
    if (!secret) throw new Error("STRIPE_BILLING_WEBHOOK_SECRET is not configured");
    return stripe.webhooks.constructEvent(rawBody, signature, secret);
}

// Reads back the {teamId, userId, planId} metadata stamped onto the Stripe subscription
// at checkout time (see subscription_data.metadata above), so a later renewal invoice
// can be fulfilled without depending on our own DB already having a row for it.
export async function getSubscriptionMetadata(subscriptionId: string): Promise<{
    teamId?: string;
    userId?: string;
    planId?: string;
    interval?: string;
}> {
    if (!stripe) throw new Error("Stripe is not configured");
    const subscription = await stripe.subscriptions.retrieve(subscriptionId);
    return subscription.metadata || {};
}
