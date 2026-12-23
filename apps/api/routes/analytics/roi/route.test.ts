import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Equivalence test for the I-04 rewrite: the route used to load every lead +
// usage log and reduce in memory; it now uses count/aggregate for all-time
// figures and a window-bounded query for the monthly history. These tests pin the
// output for a fixed dataset so the aggregate rewrite can't silently change a
// number.

const { mockGetCurrentContext, mockPrisma } = vi.hoisted(() => ({
    mockGetCurrentContext: vi.fn(),
    mockPrisma: {
        campaign: { findMany: vi.fn() },
        lead: { count: vi.fn(), aggregate: vi.fn(), findMany: vi.fn() },
        lLMUsageLog: { aggregate: vi.fn(), findMany: vi.fn() },
    },
}));

vi.mock("@/lib/auth", () => ({ getCurrentContext: mockGetCurrentContext }));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));

import { GET } from "./route";
import { SENT_EMAIL_WHERE, WON_WHERE } from "@/modules/analytics/service/analyticsService";

function req(url = "http://localhost/api/analytics/roi") {
    return new Request(url) as any;
}

describe("GET /analytics/roi - aggregate rewrite (I-04)", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(new Date("2026-12-23T12:00:00Z"));
        mockGetCurrentContext.mockResolvedValue({ userId: "user-1", teamId: "team-1" });

        // All-time figures (as the DB would return them for the dataset):
        // 5 leads total, 1 opportunity, 3 wins, revenue sum 1500, spend 200.
        mockPrisma.lead.count.mockImplementation(({ where }: any) => {
            if (where.wonAt === null) return Promise.resolve(2);
            if (where.OR === WON_WHERE.OR) return Promise.resolve(3);
            if (where.status?.in) return Promise.resolve(1);
            return Promise.resolve(5);
        });
        mockPrisma.lead.aggregate.mockResolvedValue({ _sum: { value: 1500 } });
        mockPrisma.lLMUsageLog.aggregate.mockResolvedValue({ _sum: { cost: 200 }, _min: { createdAt: new Date("2026-10-24T19:00:00Z") } });

        // In-window won leads, one with a value and one without, both dated to the current month.
        const midThisMonth = new Date("2026-12-15T12:00:00Z");
        mockPrisma.lead.findMany.mockResolvedValue([
            { value: 1000, wonAt: midThisMonth },
            { value: null, wonAt: midThisMonth },
        ]);
        mockPrisma.lLMUsageLog.findMany.mockResolvedValue([
            { cost: 200, createdAt: midThisMonth },
        ]);

        mockPrisma.campaign.findMany.mockResolvedValue([
            {
                id: "c1",
                name: "Q1",
                status: "active",
                _count: { emails: 10, leadList: 5 },
                variants: [{ openCount: 5, replyCount: 2 }],
            },
        ]);
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it("reproduces the funnel/financial figures the in-memory reduce produced", async () => {
        const res = await GET(req());
        const body = await res.json();

        expect(body.funnel).toEqual({
            totalLeads: 5,
            totalSent: 10,
            opportunities: 1,
            wins: 3,
            conversionRate: 60, // 3/5 * 100
        });
        expect(body.financials).toEqual({
            spend: 200,
            revenue: 1500,
            roi: 650, // (1500-200)/200 * 100
            profit: 1300,
        });
        expect(body.campaigns).toEqual([
            { id: "c1", name: "Q1", sent: 10, openRate: 50, replyRate: 20, status: "active" },
        ]);
    });

    it("buckets in-window revenue/spend into the current month and zeros the rest", async () => {
        const res = await GET(req());
        const body = await res.json();

        expect(body.history).toHaveLength(6);
        const currentKey = "2026-12";
        const current = body.history.find((h: { date: string }) => h.date === currentKey);
        expect(current).toEqual({ date: currentKey, revenue: 1000, spend: 200 });

        // Every other month bucket is empty for this dataset.
        const others = body.history.filter((h: { date: string }) => h.date !== currentKey);
        expect(others.every((h: { revenue: number; spend: number }) => h.revenue === 0 && h.spend === 0)).toBe(true);
    });

    it("derives the history window from the caller's months param (guards deep windows)", async () => {
        await GET(req("http://localhost/api/analytics/roi?months=24"));

        const leadHistoryCall = mockPrisma.lead.findMany.mock.calls[0][0];
        // Midnight on 1 January 2025 in India, 23 months before December 2026.
        const cutoff: Date = leadHistoryCall.where.AND[1].wonAt.gte;
        expect(cutoff.toISOString()).toBe("2024-12-31T18:30:00.000Z");
        // The history query stays scoped to won leads - if this predicate were
        // dropped, non-won leads would inflate every bucket (the in-reduce status
        // guard is gone now that the query filters). Dated by wonAt only.
        expect(leadHistoryCall.where.AND).toEqual([WON_WHERE, { wonAt: { gte: cutoff } }]);
        // Usage-log history uses the same cutoff.
        expect(mockPrisma.lLMUsageLog.findMany.mock.calls[0][0].where.createdAt.gte.getTime()).toBe(cutoff.getTime());
    });

    it("counts only sent emails for each campaign", async () => {
        await GET(req());

        expect(mockPrisma.campaign.findMany.mock.calls[0][0].include._count.select.emails).toEqual({ where: SENT_EMAIL_WHERE });
        expect(SENT_EMAIL_WHERE.status.in).toContain("replied");
        for (const unsent of ["draft", "draft_ready", "queued", "failed"]) expect(SENT_EMAIL_WHERE.status.in).not.toContain(unsent);
    });

    it("shows no rates for a campaign with nothing sent, whatever the variant counters say", async () => {
        mockPrisma.campaign.findMany.mockResolvedValue([
            { id: "c1", name: "Q1", status: "draft", _count: { emails: 0, leadList: 5 }, variants: [{ openCount: 5, replyCount: 2 }] },
        ]);

        const body = await (await GET(req())).json();

        expect(body.campaigns[0]).toMatchObject({ sent: 0, openRate: 0, replyRate: 0 });
    });

    it("reports won deals that have no date", async () => {
        const body = await (await GET(req())).json();

        expect(body.undatedWins).toBe(2);
        const call = mockPrisma.lead.count.mock.calls.find(([args]) => args.where.wonAt === null)![0];
        expect(call.where).toEqual({ teamId: "team-1", ...WON_WHERE, wonAt: null });
    });

    describe("this month so far against the same days last month", () => {
        const wins = (...rows: [number, string][]) =>
            mockPrisma.lead.findMany.mockResolvedValue(rows.map(([value, at]) => ({ value, wonAt: new Date(at) })));
        const compare = async (today: string, query = "") => {
            vi.setSystemTime(new Date(today));
            mockPrisma.lLMUsageLog.findMany.mockResolvedValue([]);
            return (await (await GET(req("http://localhost/api/analytics/roi" + query))).json()).comparison;
        };

        it("on 23 December covers 1 to 23 November", async () => {
            // India midnight is 18:30 UTC the evening before.
            wins([1, "2026-10-31T18:29:00Z"], [2, "2026-10-31T18:30:00Z"], [4, "2026-11-23T18:29:00Z"],
                [8, "2026-11-23T18:30:00Z"], [16, "2026-11-30T18:30:00Z"]);

            expect(await compare("2026-12-23T12:00:00Z")).toEqual({
                current: { from: "2026-12-01", to: "2026-12-23", dealValue: 16, aiCost: 0 },
                previous: { from: "2026-11-01", to: "2026-11-23", dealValue: 6, aiCost: 0 },
            });
        });

        it("on 31 March compares with all of February", async () => {
            wins([1, "2026-01-31T18:30:00Z"], [2, "2026-02-28T18:29:00Z"], [4, "2026-02-28T18:30:00Z"]);

            const { current, previous } = await compare("2026-03-31T12:00:00Z");

            expect(previous).toEqual({ from: "2026-02-01", to: "2026-02-28", dealValue: 3, aiCost: 0 });
            expect(current).toEqual({ from: "2026-03-01", to: "2026-03-31", dealValue: 4, aiCost: 0 });
        });

        it("in January compares with December of the year before, on India's date", async () => {
            // 19:00 UTC on 4 January is already 5 January in India.
            const { current, previous } = await compare("2027-01-04T19:00:00Z");

            expect(current).toMatchObject({ from: "2027-01-01", to: "2027-01-05" });
            expect(previous).toMatchObject({ from: "2026-12-01", to: "2026-12-05" });
        });

        it("loads last month even when the chart window is one month", async () => {
            await compare("2026-12-23T12:00:00Z", "?months=1");

            const lead = mockPrisma.lead.findMany.mock.calls[0][0].where.AND[1].wonAt.gte;
            expect(lead.toISOString()).toBe("2026-10-31T18:30:00.000Z");
            expect(mockPrisma.lLMUsageLog.findMany.mock.calls[0][0].where.createdAt.gte).toEqual(lead);
        });

        it("totals AI usage cost for both periods", async () => {
            mockPrisma.lLMUsageLog.findMany.mockResolvedValue([
                { cost: 3, createdAt: new Date("2026-11-05T00:00:00Z") },
                { cost: 5, createdAt: new Date("2026-11-25T00:00:00Z") },
                { cost: 7, createdAt: new Date("2026-12-05T00:00:00Z") },
            ]);

            const body = await (await GET(req())).json();

            expect(body.comparison.previous.aiCost).toBe(3);
            expect(body.comparison.current.aiCost).toBe(7);
        });

        // Old usage records are deleted after 60 days by default, so on the 31st the 1st of last month can be gone.
        it("gives no AI cost for last month when its first records have been deleted", async () => {
            const oldest = (at: string) => mockPrisma.lLMUsageLog.aggregate.mockResolvedValue({ _sum: { cost: 9 }, _min: { createdAt: new Date(at) } });

            oldest("2026-07-02T04:00:00Z");
            expect((await compare("2026-08-31T12:00:00Z")).previous).toMatchObject({ from: "2026-07-01", aiCost: null });

            // Nothing deleted: records go back further than last month.
            oldest("2026-05-10T04:00:00Z");
            expect((await compare("2026-08-31T12:00:00Z")).previous.aiCost).toBe(0);

            // A quiet start to last month is not a gap: those days are still kept.
            oldest("2026-11-10T04:00:00Z");
            expect((await compare("2026-12-23T12:00:00Z")).previous.aiCost).toBe(0);
        });

        it("says when the AI usage records start, on India's date", async () => {
            const body = await (await GET(req())).json();

            expect(body.aiCostSince).toBe("2026-10-25");
            expect(mockPrisma.lLMUsageLog.aggregate.mock.calls[0][0]._min).toEqual({ createdAt: true });
        });

        it("puts a win late on the last day of a month, UTC, into India's next month", async () => {
            wins([50, "2026-11-30T19:00:00Z"]);

            const body = await (await GET(req())).json();

            expect(body.history.find((h: { date: string }) => h.date === "2026-12").revenue).toBe(50);
            expect(body.history.find((h: { date: string }) => h.date === "2026-11").revenue).toBe(0);
        });
    });

    it("treats empty aggregates (null _sum) as zero", async () => {
        mockPrisma.lead.aggregate.mockResolvedValue({ _sum: { value: null } });
        mockPrisma.lLMUsageLog.aggregate.mockResolvedValue({ _sum: { cost: null }, _min: { createdAt: null } });

        const res = await GET(req());
        const body = await res.json();

        expect(body.financials).toEqual({ spend: 0, revenue: 0, roi: 0, profit: 0 });
        expect(body.aiCostSince).toBeNull();
    });

    it("rejects an unauthenticated caller before running any query", async () => {
        mockGetCurrentContext.mockResolvedValue({ teamId: null });

        const res = await GET(req());

        expect(res.status).toBe(401);
        expect(mockPrisma.lead.count).not.toHaveBeenCalled();
    });
});
