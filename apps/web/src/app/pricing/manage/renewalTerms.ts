// What a plan purchase commits the buyer to, shown next to the button that charges them.
// Mirrors the API: India pays in INR through Razorpay as a one-off order that does not renew
// (gatewaySelector.ts), with a reminder 3 days before a monthly period ends
// (renewalReminders.ts MONTHLY_REMINDER_DAYS). Plans aren't sold outside India yet: checkout refuses
// other countries. Checkout only sells monthly plans today.
export function renewalTerms(country: string, price: string | null): string {
    if (country.trim().toUpperCase() === "IN") {
        const amount = price ? `${price} plus GST` : "the price shown at checkout plus GST";
        return `One payment of ${amount} for 1 month. Does not renew automatically. We remind you 3 days before it ends.`;
    }
    return "Plans can't be bought outside India yet.";
}
