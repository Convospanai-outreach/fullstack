import { beforeEach, describe, expect, it, vi } from "vitest";

const { queryRaw } = vi.hoisted(() => ({ queryRaw: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { $queryRaw: queryRaw } }));

import { getClosedBefore, getDeals } from "./deals";
import { lastWeek, parseWeek, thisWeekSoFar } from "./period";

/** A time on the India clock. */
const at = (value: string) => new Date(`${value}+05:30`);
const NOW = at("2026-12-24T14:15");
const LONG_AGO = at("2026-01-01T09:30");
const CLOSED = { won: 0, lost: 0, undatedWon: 0, undatedLost: 0, medianDays: null as number | null, reasons: null as Array<{ reason: string | null; count: number }> | null };

let closed: typeof CLOSED;
let stalled: object[];
const deals = (period = lastWeek(NOW), firstLeadAt = LONG_AGO) => getDeals("team", period, firstLeadAt, NOW);

describe("deals on the Growth Pulse", () => {
    beforeEach(() => {
        closed = CLOSED;
        stalled = [];
        queryRaw.mockReset().mockImplementation(async ({ sql }: { sql: string }) => (sql.includes('"undatedLost"') ? [closed] : stalled));
    });

    it("covers the 13 weeks that end with the week shown, or up to now for the week so far", async () => {
        expect((await deals()).closed).toMatchObject({ from: at("2026-09-21T00:00"), to: at("2026-12-21T00:00") });
        expect((await deals(thisWeekSoFar(NOW))).closed).toMatchObject({ from: at("2026-09-28T00:00"), to: NOW });
    });

    it("starts no earlier than the day of the first lead, and counts nothing for a week before it", async () => {
        expect((await deals(undefined, at("2026-12-01T18:00"))).closed).toMatchObject({ from: at("2026-12-01T00:00") });
        queryRaw.mockClear();
        expect(await deals(parseWeek("2026-11-25", NOW)!, at("2026-12-01T18:00"))).toEqual({ closed: null, stalled: null });
        expect(queryRaw).not.toHaveBeenCalled();
    });

    it("gives a win rate from 20 closed deals, and a median from five wins", async () => {
        closed = { ...CLOSED, won: 4, lost: 15, medianDays: 12.3 };
        expect((await deals()).closed).toMatchObject({ won: 4, lost: 15, winRate: null, medianDaysToWin: null });
        closed = { ...CLOSED, won: 5, lost: 15, medianDays: 12.34 };
        expect((await deals()).closed).toMatchObject({ winRate: 25, medianDaysToWin: 12.3 });
    });

    it("lists the reasons with most deals first and Not given last, where a code it does not know belongs too", async () => {
        closed = { ...CLOSED, lost: 11, reasons: [
            { reason: null, count: 5 }, { reason: "OTHER", count: 1 }, { reason: "NO_BUDGET", count: 1 }, { reason: "PRICE", count: 2 }, { reason: "TOO_FAR", count: 2 },
        ] };
        expect((await deals()).closed!.reasons).toEqual([
            { key: "PRICE", label: "Price", count: 2 }, { key: "NO_BUDGET", label: "No budget", count: 1 }, { key: "OTHER", label: "Other", count: 1 },
            { key: "NOT_GIVEN", label: "Not given", count: 7 },
        ]);
    });

    it("says how many wins and losses have no date", async () => {
        closed = { ...CLOSED, undatedWon: 2, undatedLost: 1 };
        expect((await deals()).closed!.undated).toEqual({ won: 2, lost: 1 });
    });

    it("reads what is stalled now only for the last full week and the week so far", async () => {
        for (const period of [lastWeek(NOW), thisWeekSoFar(NOW)]) expect((await deals(period)).stalled).toEqual({ count: 0, value: 0, withoutValue: 0, longest: [] });
        expect((await deals(parseWeek("2026-12-07", NOW)!)).stalled).toBeNull();
    });

    it("names the stalled deals by person and company, else by email, with whole days in the stage", async () => {
        const row = { count: 9, value: 1200, withoutValue: 7, id: "a", fullName: "Asha Rao", company: "Acme", email: "a@example.com", dealValue: 1200, since: at("2026-12-01T14:16") };
        stalled = [row, { ...row, id: "b", fullName: " ", company: null, dealValue: 0 }, { ...row, id: "c", fullName: null, company: null, email: null, dealValue: null }];
        expect((await deals()).stalled).toEqual({ count: 9, value: 1200, withoutValue: 7, longest: [
            { id: "a", name: "Asha Rao, Acme", days: 22, value: 1200 },
            { id: "b", name: "a@example.com", days: 22, value: null },
            { id: "c", name: "Unnamed lead", days: 22, value: null },
        ] });
    });
});

describe("the 13 weeks before, for the win rate rule", () => {
    const row = { won: 3, lost: 4, leads: 50, leadsBefore: 40 };
    const before = (period = lastWeek(NOW), firstLeadAt = LONG_AGO) => getClosedBefore("team", period, firstLeadAt, NOW);
    beforeEach(() => { queryRaw.mockReset().mockResolvedValue([row]); });

    it("covers the same length of time, up to where the page's closed deals start", async () => {
        expect(await before()).toEqual({ from: at("2026-06-22T00:00"), to: at("2026-09-21T00:00"), won: 3, lost: 4, leads: { current: 50, previous: 40 } });
        // The week so far: from Mon 28 Sep up to now is 87 days, 14 hours and 15 minutes.
        expect(await before(thisWeekSoFar(NOW))).toMatchObject({ from: at("2026-07-02T09:45"), to: at("2026-09-28T00:00") });
    });

    it("is not there, and not counted, unless the first lead is from before those weeks", async () => {
        expect(await before(undefined, new Date(at("2026-06-22T00:00").getTime() - 1))).not.toBeNull();
        queryRaw.mockClear();
        expect(await before(undefined, at("2026-06-22T00:00"))).toBeNull();
        expect(await before(undefined, at("2026-12-01T00:00"))).toBeNull();
        expect(queryRaw).not.toHaveBeenCalled();
    });
});
