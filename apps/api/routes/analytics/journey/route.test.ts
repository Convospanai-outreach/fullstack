import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Pins the journey numbers for a fixed dataset: stage counts and queue totals now come from
// the database (groupBy / count) instead of loading every lead and queue row.

const { mockGetCurrentContext, mockPrisma } = vi.hoisted(() => ({
    mockGetCurrentContext: vi.fn(),
    mockPrisma: {
        lead: { groupBy: vi.fn(), findMany: vi.fn() },
        meetingCoordinationQueue: { count: vi.fn(), findMany: vi.fn() },
    },
}));

vi.mock("@/lib/auth", () => ({ getCurrentContext: mockGetCurrentContext }));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/permissions", () => ({ authorizeRole: vi.fn(), TeamRole: { VIEWER: "VIEWER" } }));

import { GET } from "./route";

const day = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-12-20T00:00:00Z").getTime();

describe("GET /analytics/journey", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.useFakeTimers();
        vi.setSystemTime(NOW);
        mockGetCurrentContext.mockResolvedValue({ userId: "user-1", teamId: "team-1" });
    });
    afterEach(() => vi.useRealTimers());

    it("counts stages in the database, treating a missing state as COLD", async () => {
        mockPrisma.lead.groupBy.mockResolvedValue([
            { pipelineState: null, _count: { _all: 2 } },
            { pipelineState: "COLD", _count: { _all: 3 } },
            { pipelineState: "WARM", _count: { _all: 4 } },
            { pipelineState: "HOT", _count: { _all: 1 } },
        ]);
        mockPrisma.lead.findMany.mockResolvedValue([]);
        mockPrisma.meetingCoordinationQueue.count.mockResolvedValue(0);
        mockPrisma.meetingCoordinationQueue.findMany.mockResolvedValue([]);

        const body = await (await GET({} as any)).json();

        expect(body.stages).toMatchObject({ cold: 5, warm: 4, hot: 1, total: 10 });
        expect(body.funnelProgress).toMatchObject({ reachedWarm: 5, reachedHot: 1, reachedCoordinating: 0 });
        expect(mockPrisma.lead.groupBy).toHaveBeenCalledWith(expect.objectContaining({ by: ["pipelineState"], where: { teamId: "team-1" } }));
        // Only leads that can contribute to an average are loaded.
        expect(mockPrisma.lead.findMany.mock.calls[0]![0].where).toMatchObject({ teamId: "team-1", OR: expect.any(Array) });
    });

    it("keeps the duration and caller figures for a fixed dataset", async () => {
        mockPrisma.lead.groupBy.mockResolvedValue([{ pipelineState: "WARM", _count: { _all: 1 } }, { pipelineState: "HOT", _count: { _all: 1 } }]);
        mockPrisma.lead.findMany.mockResolvedValue([
            // Created 10 days ago, went WARM 8 days ago and is still WARM: cold 2d, warm 8d.
            { pipelineState: "WARM", createdAt: new Date(NOW - 10 * day), pipelineStateChangedAt: new Date(NOW - 8 * day), hotAt: null },
            // Hot 2 days ago and still HOT: cold 1d, warm 1d (changed 3d ago, hot 2d ago), hot 2d.
            { pipelineState: "HOT", createdAt: new Date(NOW - 4 * day), pipelineStateChangedAt: new Date(NOW - 3 * day), hotAt: new Date(NOW - 2 * day) },
        ]);
        mockPrisma.meetingCoordinationQueue.count
            .mockResolvedValueOnce(5) // all queue items
            .mockResolvedValueOnce(2) // claimed
            .mockResolvedValueOnce(1); // completed
        mockPrisma.meetingCoordinationQueue.findMany.mockResolvedValue([
            { createdAt: new Date(NOW - 60 * 60 * 1000), updatedAt: new Date(NOW - 40 * 60 * 1000) }, // 20 min
            { createdAt: new Date(NOW - 60 * 60 * 1000), updatedAt: new Date(NOW - 20 * 60 * 1000) }, // 40 min
        ]);

        const body = await (await GET({} as any)).json();

        expect(body.durations).toEqual({ avgDaysCold: 1.5, avgDaysWarm: 4.5, avgDaysHot: 2 });
        expect(body.callerPerformance).toEqual({ totalAssignedQueue: 5, claimedTasksCount: 2, completedTasksCount: 1, bookingRate: 50, avgClaimTimeMinutes: 30 });
    });

    it("reports null, not made-up numbers, when nothing has been measured", async () => {
        mockPrisma.lead.groupBy.mockResolvedValue([{ pipelineState: "COLD", _count: { _all: 3 } }]);
        mockPrisma.lead.findMany.mockResolvedValue([]);
        mockPrisma.meetingCoordinationQueue.count.mockResolvedValue(0);
        mockPrisma.meetingCoordinationQueue.findMany.mockResolvedValue([]);

        const body = await (await GET({} as any)).json();

        expect(body.durations).toEqual({ avgDaysCold: null, avgDaysWarm: null, avgDaysHot: null });
        expect(body.callerPerformance).toMatchObject({ bookingRate: null, avgClaimTimeMinutes: null });
    });
});
