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

export function periodQuery(key: PeriodKey, now: Date): string {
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
