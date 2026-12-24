import { beforeEach, describe, expect, it, vi } from "vitest";

// Regression for roadmap I-04: the revenue series used to load every CLOSED_WON
// lead ever, then reduce in memory. It must now bound the query to the ~30-day
// window it actually reads, without changing the computed series.

const { mockGetCurrentContext, mockPrisma } = vi.hoisted(() => ({
    mockGetCurrentContext: vi.fn(),
    mockPrisma: {
        lead: { count: vi.fn(), findMany: vi.fn() },
        meeting: { count: vi.fn() },
        campaign: { findMany: vi.fn() },
        auditLog: { findMany: vi.fn() },
    },
}));

vi.mock("@/lib/auth", () => ({ getCurrentContext: mockGetCurrentContext }));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));

import { GET } from "./route";
import { WON_WHERE } from "@/modules/analytics/service/analyticsService";

describe("dashboard route - revenue series query bound (I-04)", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGetCurrentContext.mockResolvedValue({ userId: "user-1", teamId: "team-1" });
        mockPrisma.lead.count.mockResolvedValue(0);
        mockPrisma.meeting.count.mockResolvedValue(0);
        mockPrisma.campaign.findMany.mockResolvedValue([]);
        mockPrisma.auditLog.findMany.mockResolvedValue([]);
        mockPrisma.lead.findMany.mockResolvedValue([]);
    });

    it("bounds the CLOSED_WON load to the last ~month by wonAt, not all-time", async () => {
        await GET();

        const where = mockPrisma.lead.findMany.mock.calls[0][0].where;
        expect(where.teamId).toBe("team-1");
        expect(where.AND[0]).toEqual(WON_WHERE);

        // The cutoff must be at least 30 days back so it never clips the window.
        const cutoff: Date = where.AND[1].wonAt.gte;
        const daysBack = (Date.now() - cutoff.getTime()) / (24 * 60 * 60 * 1000);
        expect(daysBack).toBeGreaterThanOrEqual(30);
        // updatedAt is not a win date: editing an old deal must not move it into the window.
        expect(where.AND).toEqual([WON_WHERE, { wonAt: { gte: cutoff } }]);
    });

    it("leaves a won lead with no wonAt out of the series", async () => {
        mockPrisma.lead.findMany.mockResolvedValue([{ value: 500, wonAt: null, updatedAt: new Date() }]);

        const body = await (await GET()).json();

        expect(body.revenueSeries.reduce((sum: number, d: { value: number }) => sum + d.value, 0)).toBe(0);
    });

    it("still sums a won lead's value into its day bucket (behavior preserved)", async () => {
        // Build the won date with the same local-midnight construction the route
        // uses for its bucket keys, so the match holds regardless of the runner's
        // timezone (the local-vs-UTC key derivation is a pre-existing quirk).
        const now = new Date();
        const won = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 15);
        mockPrisma.lead.findMany.mockResolvedValue([{ value: 500, wonAt: won, updatedAt: won }]);

        const response = await GET();
        const body = await response.json();

        expect(body.revenueSeries).toHaveLength(30);
        const wonKey = won.toISOString().slice(0, 10);
        const bucket = body.revenueSeries.find((d: { day: string }) => d.day === wonKey);
        expect(bucket?.value).toBe(500);
    });
});
