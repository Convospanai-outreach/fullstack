// Report periods and what each is compared with (docs/product/METRICS.md). Weeks run Monday to Sunday, India time.
import { localDate, localDayRange } from "@/modules/inbox/localDay";

/** `from` is included, `to` is not. */
export type Period = { from: Date; to: Date };

const WEEK_DAYS = 7;
export const WEEK_MS = WEEK_DAYS * 24 * 60 * 60 * 1000;

function weekStart(date: Date) {
    const daysSinceMonday = (localDate(date).getUTCDay() + 6) % WEEK_DAYS;
    return localDayRange(date, -daysSinceMonday).start;
}

export function thisWeekSoFar(now: Date): Period {
    return { from: weekStart(now), to: now };
}

export function lastWeek(now: Date): Period {
    const to = weekStart(now);
    return { from: localDayRange(to, -WEEK_DAYS).start, to };
}

/**
 * The week a YYYY-MM-DD date falls in, on the India calendar. No date means the last full week. This week stops at now.
 * Null when it is not a real date or has not come yet.
 */
export function parseWeek(date: string | null, now: Date): Period | null {
    if (date === null) return lastWeek(now);
    const day = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00.000Z`) : null;
    // 30 February reads as an invalid date or as 2 March.
    if (!day || Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== date) return null;
    if (day > localDate(now)) return null;
    const from = weekStart(day); // midnight UTC is 5:30 the same morning in India
    const to = new Date(from.getTime() + WEEK_MS);
    return { from, to: to > now ? now : to };
}

/** The same part of each of the four weeks before, newest first. For a whole week that is the four whole weeks before it. */
export function fourWeeksBefore({ from, to }: Period): Period[] {
    return [1, 2, 3, 4].map((weeks) => ({ from: new Date(from.getTime() - weeks * WEEK_MS), to: new Date(to.getTime() - weeks * WEEK_MS) }));
}

/**
 * An equal length of time to compare with. A range that starts on this week's Monday is "this week so far" and is
 * compared with the same part of last week, so the weekdays match. Any other range is compared with the time just before it.
 */
export function previousPeriod({ from, to }: Period, now: Date): Period {
    const length = to.getTime() - from.getTime();
    const thisWeek = weekStart(now);
    const previousFrom = from.getTime() === thisWeek.getTime() && to <= now
        ? lastWeek(now).from
        : new Date(from.getTime() - length);
    return { from: previousFrom, to: new Date(previousFrom.getTime() + length) };
}
