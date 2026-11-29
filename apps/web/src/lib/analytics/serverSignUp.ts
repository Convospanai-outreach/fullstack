import { cookies } from "next/headers";
import { getGa4MeasurementId } from "@/lib/siteSettings";

// GA4 sign_up for accounts created by Google or LinkedIn sign-in. Those skip the email
// verification page that fires sign_up in the browser, so the server sends it through
// the Measurement Protocol instead. Sent only when the consent banner's cookie says
// "granted" and a _ga cookie exists, so a stale _ga alone never counts as consent.

/** GA client id ("<random>.<timestamp>") from a _ga cookie value like "GA1.1.123456.1700000000". */
export function gaClientId(cookieValue: string | undefined): string | null {
    const match = /^GA\d\.\d+\.(\d+\.\d+)$/.exec(cookieValue ?? "");
    return match ? match[1]! : null;
}

export async function trackServerSignUp(method: "google" | "linkedin"): Promise<void> {
    // Same resolution as the browser tag (app/layout.tsx), so the event lands in the same property.
    const measurementId = getGa4MeasurementId() || process.env["NEXT_PUBLIC_GA_MEASUREMENT_ID"] || process.env["NEXT_PUBLIC_GA_ID"] || "G-PJCWLF4HVJ";
    const apiSecret = process.env["GA_API_SECRET"];
    if (!apiSecret) return;
    try {
        const jar = await cookies();
        if (jar.get("cmf_analytics_consent")?.value !== "granted") return;
        const clientId = gaClientId(jar.get("_ga")?.value);
        if (!clientId) return;
        const url = `https://www.google-analytics.com/mp/collect?measurement_id=${encodeURIComponent(measurementId)}&api_secret=${encodeURIComponent(apiSecret)}`;
        // Not awaited: a slow GA must not hold up the sign-in redirect.
        void fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ client_id: clientId, events: [{ name: "sign_up", params: { method, engagement_time_msec: 1 } }] }),
            signal: AbortSignal.timeout(3000),
        }).catch(() => undefined);
    } catch {
        // Analytics must never block or fail a sign-in.
    }
}
