import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { dodoProductId } from "@/lib/dodo";
import { resolveBillingCurrency } from "@/modules/billing/service/gatewaySelector";
import { PLAN_USD_MONTHLY_CENTS } from "@/modules/billing/service/inrPricing";
import { isDodoCheckoutOn } from "@/modules/billing/service/seats";
import { minSeatsFor } from "../../../../../packages/db/teamSeats";

// Public: the /pricing page needs to show real prices before a visitor signs up.
// No team-specific data is returned, only plan definitions. Amounts are per seat.
export async function GET(req: Request) {
    try {
        const { searchParams } = new URL(req.url);
        const country = searchParams.get("country") || "IN";
        const billingCurrency = resolveBillingCurrency(country);

        const plans = await prisma.plan.findMany({ orderBy: { monthlyPrice: "asc" } });
        const common = (plan: (typeof plans)[number]) => ({
            id: plan.id,
            name: plan.name,
            minSeats: minSeatsFor(plan.name),
            creditsPerMonth: plan.creditsPerMonth,
            maxAgents: plan.maxAgents,
            features: plan.features,
        });

        if (billingCurrency === "INR") {
            const priced = plans.map((plan) => ({ ...common(plan), currency: "INR", amount: plan.monthlyPrice, yearlyAmount: plan.yearlyPrice ?? null, available: true }));
            return NextResponse.json({ currency: "INR", perSeat: true, plans: priced });
        }

        // Outside India: sold through Dodo in USD, monthly only, once Dodo checkout is on.
        const dodoOn = await isDodoCheckoutOn();
        const priced = plans.map((plan) => {
            const usd = PLAN_USD_MONTHLY_CENTS[plan.name];
            const available = dodoOn && usd !== undefined && dodoProductId(plan.name) !== null;
            return { ...common(plan), currency: "USD", amount: available ? usd : null, yearlyAmount: null, available };
        });
        return NextResponse.json({ currency: "USD", perSeat: true, plans: priced });
    } catch (error) {
        console.error("[BILLING_PLANS]", error);
        return new NextResponse("Internal Error", { status: 500 });
    }
}
