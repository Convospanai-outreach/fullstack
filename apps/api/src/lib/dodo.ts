import DodoPayments from "dodopayments";

// Dodo Payments sells the plans outside India (Razorpay sells them in India). Test mode unless
// DODO_PAYMENTS_ENVIRONMENT is exactly "live_mode", so a missing variable never charges real cards.
const apiKey = process.env["DODO_PAYMENTS_API_KEY"];
const webhookKey = process.env["DODO_PAYMENTS_WEBHOOK_KEY"];

export const dodo = apiKey
    ? new DodoPayments({
        bearerToken: apiKey,
        webhookKey: webhookKey ?? null,
        environment: process.env["DODO_PAYMENTS_ENVIRONMENT"] === "live_mode" ? "live_mode" : "test_mode",
    })
    : null;

export const isDodoConfigured = Boolean(apiKey && webhookKey);

/**
 * Dodo product id per Plan.name, from DODO_PLAN_PRODUCTS (JSON, e.g. {"PRO":"pdt_..."}).
 * Test and live mode have different product ids, so they are configuration, not code.
 */
export function dodoProductId(planName: string): string | null {
    try {
        const map = JSON.parse(process.env["DODO_PLAN_PRODUCTS"] || "{}");
        const id = map?.[planName];
        return typeof id === "string" && id.startsWith("pdt_") ? id : null;
    } catch {
        return null;
    }
}

/** Plan.name for a Dodo product id, the reverse of dodoProductId. */
export function planNameForDodoProduct(productId: string): string | null {
    try {
        const map = JSON.parse(process.env["DODO_PLAN_PRODUCTS"] || "{}") as Record<string, unknown>;
        return Object.entries(map).find(([, id]) => id === productId)?.[0] ?? null;
    } catch {
        return null;
    }
}
