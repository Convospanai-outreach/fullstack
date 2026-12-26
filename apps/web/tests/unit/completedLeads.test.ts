import type { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
    $queryRaw: vi.fn(),
    campaign: { findFirst: vi.fn(), findMany: vi.fn() },
    aiDraftBatch: { findFirst: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ prisma: db, DbNull: null }));
vi.mock("@/lib/auth", () => ({ getCurrentContext: async () => ({ userId: "user-1", teamId: "team-1" }) }));
vi.mock("@/lib/permissions", () => ({ authorizeRole: async () => {}, TeamRole: { VIEWER: "VIEWER", MEMBER: "MEMBER" } }));
vi.mock("@/lib/campaignService", () => ({ CampaignService: { getCampaignStats: async () => ({}) } }));

import { withCompletedLeads } from "@/lib/campaigns/completedLeads";

const campaign = { id: "c1", name: "Sequence", completedCount: 0, targetCount: 4, leadList: [], createdAt: new Date() };
const params = { params: Promise.resolve({ id: "c1" }) };
const request = () => new Request("http://localhost/api/campaigns");

beforeEach(() => {
    vi.clearAllMocks();
    db.$queryRaw.mockResolvedValue([{ campaignId: "c1", completed: 3 }]);
    db.campaign.findFirst.mockResolvedValue(campaign);
    db.campaign.findMany.mockResolvedValue([campaign]);
    db.aiDraftBatch.findFirst.mockResolvedValue(null);
});

describe("withCompletedLeads", () => {
    it("asks nothing for an empty list", async () => {
        expect(await withCompletedLeads("team-1", [])).toEqual([]);
        expect(db.$queryRaw).not.toHaveBeenCalled();
    });

    it("keeps the higher of the stored and sequence counts", async () => {
        const rows = await withCompletedLeads("team-1", [{ id: "c1", completedCount: 1 }, { id: "c2", completedCount: 7 }]);
        expect(rows.map((row) => row.completedCount)).toEqual([3, 7]);
    });

    it("passes a query failure on", async () => {
        db.$queryRaw.mockRejectedValue(new Error("down"));
        await expect(withCompletedLeads("team-1", [campaign])).rejects.toThrow("down");
    });
});

describe("the campaign routes the screens read", () => {
    it("lists completed sequence leads", async () => {
        const { GET } = await import("@/app/api/campaigns/route");
        expect((await (await GET(request())).json())[0].completedCount).toBe(3);
    });

    it("shows them on one campaign", async () => {
        const { GET } = await import("@/app/api/campaigns/[id]/route");
        expect((await (await GET(request(), params)).json()).completedCount).toBe(3);
    });

    it("counts them in that campaign's analytics", async () => {
        const { GET } = await import("@/app/api/campaigns/[id]/analytics/route");
        expect(await (await GET(request() as NextRequest, params)).json()).toMatchObject({ completedCount: 3, completionRate: 75 });
    });
});
