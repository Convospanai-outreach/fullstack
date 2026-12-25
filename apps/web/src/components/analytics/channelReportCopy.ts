// Dates and wording for the channel report. The numbers come from the API (apps/api/src/modules/growth) already counted.
import { DAY_MS, INDIA_OFFSET_MS } from "@/lib/growth/pulseCopy";

export { changeText, periodText } from "@/lib/growth/pulseCopy";

export const PERIODS = [
    { key: "this_week", label: "This week so far" },
    { key: "last_week", label: "Last week" },
    { key: "30_days", label: "Last 30 days" },
    { key: "90_days", label: "Last 90 days" },
] as const;
export type PeriodKey = (typeof PERIODS)[number]["key"];
/** Dates from a link, such as an action on the Growth Pulse. The API checks them. */
export type LinkedDates = { from: string; to: string };

export function linkedDates({ from, to }: { from?: string | string[]; to?: string | string[] }): LinkedDates | null {
    return typeof from === "string" && typeof to === "string" ? { from, to } : null;
}

export function periodQuery(key: PeriodKey | LinkedDates, now: Date): string {
    if (typeof key !== "string") return new URLSearchParams(key).toString();
    const day = Math.floor((now.getTime() + INDIA_OFFSET_MS) / DAY_MS);
    // Day 0 was a Thursday, three days after a Monday.
    const monday = (day - ((day + 3) % 7)) * DAY_MS - INDIA_OFFSET_MS;
    const query = (from: number, to?: number) =>
        new URLSearchParams({ from: new Date(from).toISOString(), ...(to === undefined ? {} : { to: new Date(to).toISOString() }) }).toString();

    // No end: the server uses its own clock. It slides a range that ends in its future back, start included.
    if (key === "this_week") return query(monday);
    if (key === "last_week") return query(monday - 7 * DAY_MS, monday);
    return query(now.getTime() - (key === "30_days" ? 30 : 90) * DAY_MS, now.getTime());
}
