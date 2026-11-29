// What a plan purchase commits the buyer to, shown next to the button that charges them.
// Mirrors the API: India pays in INR through Razorpay as a one-off order that does not renew
// (gatewaySelector.ts), with a reminder 3 days before a monthly period ends
// (renewalReminders.ts MONTHLY_REMINDER_DAYS); every other country goes to a Stripe
// subscription, which renews on its own. Checkout only sells monthly plans today.
export function renewalTerms(country: string, price: string | null): string {
    if (country.trim().toUpperCase() === "IN") {
        const amount = price ? `${price} plus GST` : "the price shown at checkout plus GST";
        return `One payment of ${amount} for 1 month. Does not renew automatically. We remind you 3 days before it ends.`;
    }
    return `Billed ${price ?? "the price shown at checkout"} every month. Renews automatically until you cancel.`;
}
