import { beforeEach, describe, expect, it, vi } from "vitest";

const { findFirst, queryRaw, count } = vi.hoisted(() => ({ findFirst: vi.fn(), queryRaw: vi.fn(), count: vi.fn() }));
vi.mock("@/lib/db", () => ({
    prisma: {
        $queryRaw: queryRaw, lead: { findFirst }, meeting: { count }, message: { count }, whatsAppMessage: { count }, leadActivity: { count },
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
        findFirst.mockReset().mockResolvedValue({ createdAt: new Date("2026-12-01T06:00:00.000Z") });
        queryRaw.mockReset().mockImplementation(async ({ sql }: { sql: string }) => {
            if (sql.includes("undatedWins") && sql.includes("json_build_object")) return [{ current: ZERO, previous: ZERO, undatedWins: 0 }];
            if (sql.includes('AS "perPeriod"')) return []; // reply mood
            if (sql.includes('AS "undatedLost"')) return [{ won: 1, lost: 1, undatedWon: 0, undatedLost: 0, medianDays: 3, reasons: null }];
            if (sql.includes('AS "withoutValue"')) return [];
            if (sql.includes("UNION ALL") || sql.includes(") new_leads")) return [{ leads: 0, contacted: 0, replied: 0, meetings: 0, won: 0 }];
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

    it("passes the team as a parameter to every query", async () => {
        await getGrowthPulse("team-1", lastWeek(NOW), NOW);
        expect(queryRaw.mock.calls.length).toBeGreaterThan(3);
        for (const [query] of queryRaw.mock.calls) {
            expect(query.values).toContain("team-1");
            expect(query.sql).not.toContain("team-1");
        }
    });
});
