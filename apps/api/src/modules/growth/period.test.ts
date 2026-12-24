import { describe, expect, it } from "vitest";
import { fourWeeksBefore, lastWeek, parseWeek, previousPeriod, thisWeekSoFar } from "./period";

// India is UTC+5:30, so an India midnight is 18:30 UTC the day before.
// Thursday 24 Dec 2026, 14:15 in India. That week's Monday is 21 Dec.
const NOW = new Date("2026-12-24T08:45:00.000Z");
const MONDAY = new Date("2026-12-20T18:30:00.000Z");
const utc = (value: string) => new Date(value);

describe("thisWeekSoFar", () => {
    it("runs from Monday midnight in India to now", () => {
        expect(thisWeekSoFar(NOW)).toEqual({ from: MONDAY, to: NOW });
    });

    it("uses the India day at the turn of the week, not the UTC day", () => {
        // Sunday 23:59 in India is still the old week; a minute later it is Monday. Both are Sunday in UTC.
        expect(thisWeekSoFar(utc("2026-12-20T18:29:00.000Z")).from).toEqual(utc("2026-12-13T18:30:00.000Z"));
        expect(thisWeekSoFar(utc("2026-12-20T18:31:00.000Z")).from).toEqual(MONDAY);
    });
});

describe("lastWeek", () => {
    it("is the whole Monday to Sunday before this week", () => {
        expect(lastWeek(NOW)).toEqual({ from: utc("2026-12-13T18:30:00.000Z"), to: MONDAY });
    });
});

describe("previousPeriod", () => {
    it("compares this week so far with the same part of last week, not with the days just before", () => {
        // Mon 14 Dec 00:00 to Thu 17 Dec 14:15, India time.
        expect(previousPeriod(thisWeekSoFar(NOW), NOW)).toEqual({
            from: utc("2026-12-13T18:30:00.000Z"),
            to: utc("2026-12-17T08:45:00.000Z"),
        });
    });

    it("compares last week with the week before it", () => {
        expect(previousPeriod(lastWeek(NOW), NOW)).toEqual({ from: utc("2026-12-06T18:30:00.000Z"), to: utc("2026-12-13T18:30:00.000Z") });
    });

    it("compares any other range with the equal length just before it", () => {
        const range = { from: utc("2026-12-01T00:00:00.000Z"), to: utc("2026-12-11T06:00:00.000Z") };
        // 10 days 6 hours, ending where the range starts.
        expect(previousPeriod(range, NOW)).toEqual({ from: utc("2026-11-20T18:00:00.000Z"), to: range.from });
    });

    it("treats the same Monday to Thursday of an earlier week as any other range", () => {
        const range = { from: utc("2026-12-13T18:30:00.000Z"), to: utc("2026-12-17T08:45:00.000Z") };
        expect(previousPeriod(range, NOW).to).toEqual(range.from);
    });
});

describe("parseWeek", () => {
    it("is the last full week when no date is given", () => {
        expect(parseWeek(null, NOW)).toEqual(lastWeek(NOW));
    });

    it("takes any date of a week, by the India calendar", () => {
        for (const day of ["2026-12-14", "2026-12-17", "2026-12-20"]) expect(parseWeek(day, NOW)).toEqual(lastWeek(NOW));
        expect(parseWeek("2026-12-13", NOW)).toEqual({ from: utc("2026-12-06T18:30:00.000Z"), to: utc("2026-12-13T18:30:00.000Z") });
    });

    it("stops this week at now", () => {
        for (const day of ["2026-12-21", "2026-12-24"]) expect(parseWeek(day, NOW)).toEqual(thisWeekSoFar(NOW));
    });

    it("refuses a date that has not come yet in India, even one later this week", () => {
        expect(parseWeek("2026-12-25", NOW)).toBeNull();
        // 24 Dec 23:59 in India, then 25 Dec 00:01. Both are 24 Dec in UTC.
        expect(parseWeek("2026-12-25", utc("2026-12-24T18:29:00.000Z"))).toBeNull();
        expect(parseWeek("2026-12-25", utc("2026-12-24T18:31:00.000Z"))).not.toBeNull();
    });

    it("refuses anything that is not a real date", () => {
        for (const value of ["", "yesterday", "2026-02-30", "2026-13-01", "24-12-2026", "2026-12-14T00:00:00Z", "2026-1-5"]) expect(parseWeek(value, NOW), value).toBeNull();
    });
});

describe("fourWeeksBefore", () => {
    it("gives the four whole weeks before a whole week", () => {
        const weeks = fourWeeksBefore(lastWeek(NOW));
        expect(weeks).toHaveLength(4);
        expect(weeks[0]).toEqual({ from: utc("2026-12-06T18:30:00.000Z"), to: utc("2026-12-13T18:30:00.000Z") });
        expect(weeks[3]).toEqual({ from: utc("2026-11-15T18:30:00.000Z"), to: utc("2026-11-22T18:30:00.000Z") });
    });

    it("stops each of them at the same moment of the week when this week is not over", () => {
        expect(fourWeeksBefore(thisWeekSoFar(NOW))[0]).toEqual(previousPeriod(thisWeekSoFar(NOW), NOW));
    });
});
