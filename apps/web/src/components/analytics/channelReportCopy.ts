// Dates and wording for the channel report. The numbers come from the API (apps/api/src/modules/growth) already counted.
const DAY_MS = 24 * 60 * 60 * 1000;
const INDIA_OFFSET_MS = 5.5 * 60 * 60 * 1000; // no summer time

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

const india = { timeZone: "Asia/Kolkata" } as const;
const dayText = new Intl.DateTimeFormat("en-GB", { ...india, day: "numeric", month: "short" });
const timeText = new Intl.DateTimeFormat("en-US", { ...india, hour: "numeric", minute: "2-digit" });

/** "14 Dec to 20 Dec". The end is not included, so a period ending at midnight names the day before. */
export function periodText(period: { from: string; to: string }): string {
    const edge = (value: string, isEnd: boolean) => {
        const date = new Date(value);
        if ((date.getTime() + INDIA_OFFSET_MS) % DAY_MS === 0) return dayText.format(isEnd ? date.getTime() - 1 : date);
        // Some browsers put a narrow space before "PM".
        return `${dayText.format(date)}, ${timeText.format(date).replace(/\s/g, " ").toLowerCase()}`;
    };
    return `${edge(period.from, false)} to ${edge(period.to, true)}`;
}

/** The number before is always shown, never only a percentage. */
export function changeText(current: number, previous: number, format: (value: number) => string = (value) => value.toLocaleString("en-US")): string {
    if (current === previous) return "same as before";
    return `${current > previous ? "up" : "down"} from ${format(previous)}`;
}
