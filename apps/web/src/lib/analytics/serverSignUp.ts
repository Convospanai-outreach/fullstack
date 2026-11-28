import { cookies } from "next/headers";

// GA4 sign_up for accounts created by Google or LinkedIn sign-in. Those skip the email
// verification page that fires sign_up in the browser, so the server sends it through
// the Measurement Protocol instead. The _ga cookie exists only after analytics consent
// (the consent banner deletes it on refusal), so no cookie means no event.

/** GA client id ("<random>.<timestamp>") from a _ga cookie value like "GA1.1.123456.1700000000". */
export function gaClientId(cookieValue: string | undefined): string | null {
    const match = /^GA\d\.\d+\.(\d+\.\d+)$/.exec(cookieValue ?? "");
    return match ? match[1]! : null;
}

export async function trackServerSignUp(method: "google" | "linkedin"): Promise<void> {
    const measurementId = process.env["NEXT_PUBLIC_GA_MEASUREMENT_ID"] || process.env["GA_MEASUREMENT_ID"];
    const apiSecret = process.env["GA_API_SECRET"];
    if (!measurementId || !apiSecret) return;
    try {
        const clientId = gaClientId((await cookies()).get("_ga")?.value);
        if (!clientId) return;
        const url = `https://www.google-analytics.com/mp/collect?measurement_id=${encodeURIComponent(measurementId)}&api_secret=${encodeURIComponent(apiSecret)}`;
        await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ client_id: clientId, events: [{ name: "sign_up", params: { method, engagement_time_msec: 1 } }] }),
            signal: AbortSignal.timeout(3000),
        });
    } catch {
        // Analytics must never block or fail a sign-in.
    }
}
