// Picks which payment gateway and currency a subscription checkout should use,
// based on the billing country the customer already provides at checkout.
// Pattern-matched after DbFactory.getClient(region): a small static selector
// with one safe default, not a general abstraction framework.

export type BillingGateway = "RAZORPAY" | "DODO";
export type BillingCurrency = "INR" | "USD" | "EUR";

const EUR_COUNTRIES = new Set(["DE", "FR", "IT", "ES", "NL", "BE", "AT", "IE", "PT", "FI"]);

export function resolveBillingCurrency(country: string): BillingCurrency {
    const normalized = country.trim().toUpperCase();
    if (normalized === "IN") return "INR";
    if (EUR_COUNTRIES.has(normalized)) return "EUR";
    return "USD";
}

// India pays in INR through Razorpay. Elsewhere Dodo sells the plans in USD (EUR countries too: the
// Dodo products are priced in USD), but only once Dodo checkout is on; until then there is no gateway.
export function resolveGateway(currency: BillingCurrency, dodoOn = false): BillingGateway | null {
    if (currency === "INR") return "RAZORPAY";
    return dodoOn ? "DODO" : null;
}
