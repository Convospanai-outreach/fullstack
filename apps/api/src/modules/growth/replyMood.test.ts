import { beforeEach, describe, expect, it, vi } from "vitest";

const { queryRaw } = vi.hoisted(() => ({ queryRaw: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { $queryRaw: queryRaw } }));

import { lastWeek, thisWeekSoFar } from "./period";
import { getReplyMood } from "./replyMood";

/** A time on the India clock. */
const at = (value: string) => new Date(`${value}+05:30`);
const NOW = at("2026-12-24T14:15");
const LONG_AGO = at("2026-01-01T00:00");
/** One label's count in the week shown, and nothing in the seven before. */
const shownWeek = (label: string | null, count: number) => ({ label, perPeriod: [count, 0, 0, 0, 0, 0, 0, 0] });
const week = async (...rows: Array<{ label: string | null; perPeriod: number[] }>) => {
    queryRaw.mockResolvedValue(rows);
    return (await getReplyMood("team", lastWeek(NOW), LONG_AGO))[0]!;
};

describe("getReplyMood", () => {
    beforeEach(() => { queryRaw.mockReset().mockResolvedValue([]); });

    it("covers the week shown and the seven whole weeks before it, newest first", async () => {
        const weeks = await getReplyMood("team", lastWeek(NOW), LONG_AGO);
        expect(weeks.map(({ from }) => from)).toEqual(
            ["2026-12-14", "2026-12-07", "2026-11-30", "2026-11-23", "2026-11-16", "2026-11-09", "2026-11-02", "2026-10-26"].map((day) => at(`${day}T00:00`)),
        );
        expect(weeks[0]!.to).toEqual(at("2026-12-21T00:00"));
        for (const [index, { to, soFar }] of weeks.entries()) {
            if (index > 0) expect(to).toEqual(weeks[index - 1]!.from);
            expect(soFar).toBe(false);
        }
    });

    it("marks only this week as so far, and keeps the weeks before it whole", async () => {
        const [first, second] = await getReplyMood("team", thisWeekSoFar(NOW), LONG_AGO);
        expect(first).toMatchObject({ from: at("2026-12-21T00:00"), to: NOW, soFar: true });
        expect(second).toMatchObject({ from: at("2026-12-14T00:00"), to: at("2026-12-21T00:00"), soFar: false });
    });

    it("leaves out weeks that ended before the team's first lead, and keeps the week it came in", async () => {
        const from = async (firstLeadAt: string) => (await getReplyMood("team", lastWeek(NOW), at(firstLeadAt))).map((item) => item.from);
        expect(await from("2026-12-13T23:59:59")).toEqual([at("2026-12-14T00:00"), at("2026-12-07T00:00")]);
        expect(await from("2026-12-14T00:00")).toEqual([at("2026-12-14T00:00")]);
        expect(await from("2026-12-22T10:00")).toEqual([]);
    });

    it("puts UNSURE, no label and an unknown label in Not read by AI", async () => {
        const mood = await week(
            shownWeek("INTERESTED", 1), shownWeek("QUESTION", 2), shownWeek("NOT_INTERESTED", 3), shownWeek("DNC", 4),
            shownWeek("UNSURE", 5), shownWeek(null, 6), shownWeek("MAYBE_LATER", 7),
        );
        expect(mood.counts).toEqual({ interested: 1, question: 2, notInterested: 3, askedToStop: 4, notRead: 18 });
        expect(mood.total).toBe(28);
    });

    it("keeps automatic away messages out of the total and of every share", async () => {
        const mood = await week(shownWeek("INTERESTED", 5), shownWeek("NOT_INTERESTED", 15), shownWeek("OOO", 30));
        expect(mood).toMatchObject({ total: 20, away: 30, rates: { interested: 25, question: 0, notInterested: 75, askedToStop: 0, notRead: 0 } });
        expect(await week(shownWeek("INTERESTED", 19), shownWeek("OOO", 30))).toMatchObject({ total: 19, away: 30, rates: null });
    });

    it("gives no share under 20 replies, and none for a week with no replies", async () => {
        expect((await week(shownWeek("INTERESTED", 19))).rates).toBeNull();
        expect((await week(shownWeek("INTERESTED", 20))).rates).toMatchObject({ interested: 100 });
        expect(await week()).toMatchObject({ total: 0, away: 0, rates: null });
    });

    it("asks the database once for all eight weeks, with the team as a parameter", async () => {
        await getReplyMood("team-1", lastWeek(NOW), LONG_AGO);
        expect(queryRaw).toHaveBeenCalledTimes(1);
        const [{ sql, values }] = queryRaw.mock.calls[0]!;
        expect(values).toContain("team-1");
        expect(sql).not.toContain("team-1");
        expect(sql).not.toContain("sentimentScore");
    });
});
