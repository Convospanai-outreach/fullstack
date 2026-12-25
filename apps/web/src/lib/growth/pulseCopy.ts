// Wording that the Growth Pulse page (apps/web) and the Monday email (apps/api) both use. The two copies of this file stay
// identical (mirror-manifest.json), so the email can't say a number differently from the page.
export const DAY_MS = 24 * 60 * 60 * 1000;
export const INDIA_OFFSET_MS = 5.5 * 60 * 60 * 1000; // no summer time

export const PULSE_NUMBERS = [
    { key: "leads", label: "New leads" },
    { key: "replies", label: "Leads who replied" },
    { key: "meetings", label: "Meetings booked" },
    { key: "won", label: "Deals won" },
] as const;
/** Says which kind of number the four are. The funnel follows only the new leads (docs/product/METRICS.md). */
export const NUMBERS_COVER = "Everything that happened in the week, for any lead";
export const NO_ACTIONS = "Nothing needs to change this week.";

const india = { timeZone: "Asia/Kolkata" } as const;
const dayText = new Intl.DateTimeFormat("en-GB", { ...india, day: "numeric", month: "short" });
const timeText = new Intl.DateTimeFormat("en-US", { ...india, hour: "numeric", minute: "2-digit" });

/** "14 Dec to 20 Dec". The end is not included, so a period ending at midnight names the day before. */
export function periodText(period: { from: string | Date; to: string | Date }): string {
    const edge = (value: string | Date, isEnd: boolean) => {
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

/** What one of a unit is called. Any other unit, such as a currency code, reads the same after every number. */
const ONE: Record<string, string> = { meetings: "meeting", replies: "reply", leads: "lead", deals: "deal" };

/** What an action is worth. Estimates are fractions. Shown whole, because a decimal would look more certain than it is. */
export function sizeText(worth: { value: number; unit: string; how: string } | null): string {
    if (!worth) return "Too early to size";
    const { value, unit, how } = worth;
    const one = ONE[unit] ?? unit;
    const whole = Math.round(value);
    const size = value < 1 ? `less than 1 ${one}`
        : `${Number.isInteger(value) ? "" : "about "}${whole.toLocaleString("en-US")} ${whole === 1 ? one : unit}`;
    return `Size: ${size} (${how})`;
}
