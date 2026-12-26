import { beforeEach, describe, expect, it, vi } from "vitest";

const { findFirst, queryRaw, count, spendCount, spendEntries } = vi.hoisted(() => ({ findFirst: vi.fn(), queryRaw: vi.fn(), count: vi.fn(), spendCount: vi.fn(), spendEntries: vi.fn() }));
vi.mock("@/lib/db", () => ({
    prisma: {
        $queryRaw: queryRaw, lead: { findFirst }, meeting: { count }, message: { count }, whatsAppMessage: { count }, leadActivity: { count },
        connectedMailbox: { count },
        adSpend: { count: spendCount, findMany: spendEntries },
        team: { findUnique: async () => ({ monthlyMeetingGoal: null }) },
    },
}));

import { getGrowthPulse } from "./growthPulse";
import { lastWeek, parseWeek, thisWeekSoFar } from "./period";

const NOW = new Date("2026-12-24T08:45:00.000Z");
const ZERO = { leads: 0, replies: 0, won: 0 };

describe("getGrowthPulse", () => {
    beforeEach(() => {
        count.mockReset().mockResolvedValue(0);
        spendCount.mockReset().mockResolvedValue(0);
        spendEntries.mockReset().mockResolvedValue([]);
        findFirst.mockReset().mockResolvedValue({ createdAt: new Date("2026-12-01T06:00:00.000Z") });
        queryRaw.mockReset().mockImplementation(async ({ sql }: { sql: string }) => {
            if (sql.includes("undatedWins") && sql.includes("json_build_object")) return [{ current: ZERO, previous: ZERO, undatedWins: 0 }];
            if (sql.includes('AS "perPeriod"')) return []; // reply mood
            if (sql.includes('AS "undatedLost"')) return [{ won: 1, lost: 1, undatedWon: 0, undatedLost: 0, medianDays: 3, reasons: null }];
            if (sql.includes('AS "withoutValue"')) return [];
            if (sql.includes('AS "leadsBefore"')) return [{ won: 0, lost: 0, leads: 0, leadsBefore: 0 }];
            if (sql.includes("UNION ALL") || sql.includes(") new_leads")) return [{ leads: 0, contacted: 0, replied: 0, meetings: 0, won: 0 }];
            if (sql.includes("AS reached")) return [{ reached: false }];
            return sql.includes("AS count") ? [{ count: 0 }] : [];
        });
    });

    it("gives a quiet week no action, and says which weeks it compares", async () => {
        const pulse = await getGrowthPulse("team", lastWeek(NOW), NOW);
        expect(pulse).toMatchObject({
            weekStart: "2026-12-14", // the Monday in India; in UTC the week starts on the 13th
            thisWeekStart: "2026-12-21", soFar: false, isNewTeam: false,
            period: lastWeek(NOW), previousPeriod: { to: lastWeek(NOW).from },
            headline: "Nothing was recorded in either week: no new leads, replies, meetings or wins.",
            actions: [],
        });
    });

    it("carries the reply mood of the weeks since the team's first lead", async () => {
        const pulse = await getGrowthPulse("team", lastWeek(NOW), NOW);
        // The first lead came on Tuesday 1 December, in the week of Monday 30 November.
        expect(pulse).toMatchObject({ replyMood: [{ ...lastWeek(NOW), total: 0 }, { total: 0 }, { from: new Date("2026-11-29T18:30:00.000Z") }] });
        expect(findFirst).toHaveBeenCalledWith({ where: { teamId: "team" }, orderBy: { createdAt: "asc" }, select: { createdAt: true } });
    });

    it("carries the deals closed since the team's first lead, and what is stalled only while that is news", async () => {
        const nothing = { count: 0, value: 0, withoutValue: 0, longest: [] };
        expect(await getGrowthPulse("team", lastWeek(NOW), NOW)).toMatchObject({
            deals: { closed: { from: new Date("2026-11-30T18:30:00.000Z"), to: lastWeek(NOW).to, won: 1, lost: 1 }, stalled: nothing },
        });
        expect(await getGrowthPulse("team", parseWeek("2026-12-09", NOW)!, NOW)).toMatchObject({ deals: { stalled: null } });
    });

    it("says when the week is not over", async () => {
        expect(await getGrowthPulse("team", thisWeekSoFar(NOW), NOW)).toMatchObject({ weekStart: "2026-12-21", thisWeekStart: "2026-12-21", soFar: true });
    });

    it("counts nothing for a team that never had a lead", async () => {
        findFirst.mockResolvedValue(null);
        const pulse = await getGrowthPulse("team", lastWeek(NOW), NOW);
        expect(pulse).toEqual({ weekStart: "2026-12-14", thisWeekStart: "2026-12-21", soFar: false, isNewTeam: true, period: lastWeek(NOW), previousPeriod: expect.anything() });
        expect(queryRaw).not.toHaveBeenCalled();
    });

    it("runs the channel report once although spend uses it too, and does not count buyers", async () => {
        spendCount.mockResolvedValue(1);
        const entry = { id: "x", channel: "meta_ads", campaignName: "Diwali", startDate: new Date("2026-12-07"), endDate: new Date("2026-12-20"), amount: 1400, currency: "INR" };
        spendEntries.mockResolvedValue([entry]);
        await getGrowthPulse("team", lastWeek(NOW), NOW);
        const asked = (text: string) => queryRaw.mock.calls.filter(([{ sql }]) => sql.includes(text)).length;
        expect(asked("WITH new_leads AS")).toBe(2); // one for each week
        expect(asked('FROM "Product"')).toBe(1);
        expect(asked("customerEmail")).toBe(0);
        expect(asked("LEAD_CAPTURED")).toBe(0); // cost by campaign is only on the Channels page
        expect(spendEntries).toHaveBeenCalledTimes(1);
        // Entries that touch 7 to 20 Dec. Monday the 21st comes with them, and spendLines leaves it out.
        expect(spendEntries.mock.calls[0]![0].where).toMatchObject({ startDate: { lte: new Date("2026-12-21") }, endDate: { gte: new Date("2026-12-07") } });
    });

    it("fails as a whole when one of the newer numbers fails, as it does for the others", async () => {
        const answer = queryRaw.getMockImplementation()!;
        findFirst.mockResolvedValue({ createdAt: new Date("2026-01-01T06:00:00.000Z") });
        for (const text of ['FROM "Product"', 'AS "leadsBefore"', 'AS "undatedLost"']) {
            queryRaw.mockImplementation(async (query: { sql: string }) => {
                if (query.sql.includes(text)) throw new Error(`no answer for ${text}`);
                return answer(query);
            });
            await expect(getGrowthPulse("team", lastWeek(NOW), NOW)).rejects.toThrow(text);
        }
        queryRaw.mockImplementation(answer);
        spendCount.mockRejectedValue(new Error("no spend"));
        await expect(getGrowthPulse("team", lastWeek(NOW), NOW)).rejects.toThrow("no spend");
    });

    it("passes the team as a parameter to every query", async () => {
        findFirst.mockResolvedValue({ createdAt: new Date("2026-01-01T06:00:00.000Z") }); // old enough for every query
        spendCount.mockResolvedValue(1);
        await getGrowthPulse("team-1", lastWeek(NOW), NOW);
        expect(spendCount).toHaveBeenCalledWith({ where: { teamId: "team-1" } });
        expect(spendEntries.mock.calls[0]![0].where).toMatchObject({ teamId: "team-1" });
        expect(queryRaw.mock.calls.length).toBeGreaterThan(3);
        for (const [query] of queryRaw.mock.calls) {
            expect(query.values).toContain("team-1");
            expect(query.sql).not.toContain("team-1");
        }
    });
});
