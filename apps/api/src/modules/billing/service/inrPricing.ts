import { prisma } from "@/lib/db";

// Plans are priced in USD per seat. Indian buyers pay in INR through Razorpay: the INR seat price
// is the USD price at the day's rate plus 20%, and checkout adds GST on top (computeGstExclusive).
// Outside India the USD price is charged through Dodo, whose products carry the same amounts.

/** Monthly USD list price per seat per Plan.name, in cents. */
export const PLAN_USD_MONTHLY_CENTS: Record<string, number> = {
    PRO: 4900,
    GROWTH: 9900,
    ENTERPRISE: 14900,
};

/** Yearly USD list price per seat per Plan.name, in cents: 12 months billed once at the discounted monthly rate ($39, $79, $119 a month). */
export const PLAN_USD_YEARLY_CENTS: Record<string, number> = {
    PRO: 46800,
    GROWTH: 94800,
    ENTERPRISE: 142800,
};

const INDIA_UPLIFT = 1.2;

// European Central Bank reference rates, published once per working day; no key needed.
const USD_INR_RATE_URL = "https://api.frankfurter.dev/v1/latest?base=USD&symbols=INR";

// A rate outside this range means a bad response, not a real market move: keep the current prices.
const MIN_PLAUSIBLE_RATE = 40;
const MAX_PLAUSIBLE_RATE = 200;

/** Rounds a rupee amount up to the next whole-rupee price ending in 99 (5,174 -> 5,199). */
export function roundUpToNinetyNine(rupees: number): number {
    return Math.ceil((rupees + 1) / 100) * 100 - 1;
}

/** Monthly INR seat price in paise (Plan.monthlyPrice) for a USD price in cents. */
export function inrMonthlyPaise(usdCents: number, usdInrRate: number): number {
    return roundUpToNinetyNine((usdCents / 100) * usdInrRate * INDIA_UPLIFT) * 100;
}

/** Yearly INR seat price in paise (Plan.yearlyPrice): the whole year converted and rounded once, not twelve rounded months. */
export function inrYearlyPaise(usdCents: number, usdInrRate: number): number {
    return roundUpToNinetyNine((usdCents / 100) * usdInrRate * INDIA_UPLIFT) * 100;
}

async function requestUsdInrRate(): Promise<unknown> {
    try {
        const res = await fetch(USD_INR_RATE_URL, { signal: AbortSignal.timeout(10_000) });
        if (!res.ok) throw new Error(`USD/INR rate request failed with status ${res.status}`);
        return (await res.json())?.rates?.INR;
    } catch (error) {
        // fetch only says "fetch failed" or "terminated"; the code on the cause tells an outage from
        // a certificate problem in the logs, and the CI boot check depends on that difference.
        const code = (error as { cause?: { code?: string } })?.cause?.code;
        if (code) throw new Error(`USD/INR rate request failed: ${code}`, { cause: error });
        throw error;
    }
}

async function fetchUsdInrRate(): Promise<number> {
    const rate = await requestUsdInrRate();
    if (typeof rate !== "number" || rate < MIN_PLAUSIBLE_RATE || rate > MAX_PLAUSIBLE_RATE) {
        throw new Error(`Implausible USD/INR rate: ${String(rate)}`);
    }
    return rate;
}

/** Re-prices the paid plans in INR from today's USD rate. Throws, changing nothing, if the rate is unavailable. */
export async function refreshInrPlanPrices(): Promise<{ rate: number; prices: Record<string, number>; yearlyPrices: Record<string, number> }> {
    const rate = await fetchUsdInrRate();
    const prices: Record<string, number> = {};
    for (const [name, usdCents] of Object.entries(PLAN_USD_MONTHLY_CENTS)) {
        prices[name] = inrMonthlyPaise(usdCents, rate);
    }
    const yearlyPrices: Record<string, number> = {};
    for (const [name, usdCents] of Object.entries(PLAN_USD_YEARLY_CENTS)) {
        yearlyPrices[name] = inrYearlyPaise(usdCents, rate);
    }
    // One transaction, so a failed write cannot leave some plans on today's rate and others on the old one.
    await prisma.$transaction(
        Object.entries(prices).map(([name, monthlyPrice]) =>
            prisma.plan.updateMany({ where: { name }, data: { monthlyPrice, yearlyPrice: yearlyPrices[name] } })
        )
    );
    return { rate, prices, yearlyPrices };
}
