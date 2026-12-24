// Report periods and what each is compared with (docs/product/METRICS.md). Weeks run Monday to Sunday, India time.
import { localDate, localDayRange } from "@/modules/inbox/localDay";

/** `from` is included, `to` is not. */
export type Period = { from: Date; to: Date };

const WEEK_DAYS = 7;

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
