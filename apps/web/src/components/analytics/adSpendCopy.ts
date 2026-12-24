// Shared types, wording and requests for ad spend on the Channels page (API: /analytics/ad-spend).
import { money } from "@/components/content/ContentRoi";
import { getBrowserApiUrl } from "@/lib/api/browserBase";

export type SpendValues = { channel: string; campaignName: string; startDate: string; endDate: string; currency: string };
/** `amount` is in the currency's smallest unit. */
export type SpendEntry = SpendValues & { id: string; amount: number };
export type SpendOptions = { channels: Array<{ key: string; label: string }>; currencies: string[] };

export const SPEND_URL = getBrowserApiUrl("/analytics/ad-spend");
export const fieldClass = "w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground";

export const amountText = (amount: number, currency: string) => money([{ currency, amount }]);

const dayText = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });

export function datesText({ startDate, endDate }: Pick<SpendValues, "startDate" | "endDate">): string {
    const [start, end] = [startDate, endDate].map((date) => dayText.format(new Date(date)));
    return start === end ? start! : `${start} to ${end}`;
}

export type SpendAnswer = { ok: boolean; status: number; body: Record<string, any> | null };

/** Never throws: a request that got no answer comes back as status 0. */
export async function sendSpend(method: "POST" | "PATCH" | "DELETE", path: string, body?: string): Promise<SpendAnswer> {
    try {
        const res = await fetch(`${SPEND_URL}${path}`, body === undefined ? { method } : { method, headers: { "Content-Type": "application/json" }, body });
        return { ok: res.ok, status: res.status, body: await res.json().catch(() => null) };
    } catch {
        return { ok: false, status: 0, body: null };
    }
}

/** The server's own reason when the person can act on it. */
export const reasonFrom = ({ status, body }: SpendAnswer, fallback: string): string =>
    status >= 400 && status < 500 && typeof body?.["error"] === "string" ? body["error"] : fallback;
