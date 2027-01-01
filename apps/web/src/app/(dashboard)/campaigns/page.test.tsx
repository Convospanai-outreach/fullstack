import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
    campaign: { findMany: vi.fn() },
    lead: { groupBy: vi.fn() },
}));

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ getCurrentContext: async () => ({ userId: "u1", teamId: "t1" }) }));
vi.mock("@/modules/data-export/ui/ExportButton", () => ({ default: () => null }));

import CampaignsPage from "./page";

describe("Campaigns page lead counts", () => {
    it("counts finished leads in the database instead of loading them", async () => {
        db.campaign.findMany.mockResolvedValue([
            { id: "c1", name: "One", status: "active", createdAt: new Date(), completedCount: 0, targetCount: 0, _count: { leadList: 400 } },
        ]);
        db.lead.groupBy.mockResolvedValue([{ campaignId: "c1", _count: { _all: 137 } }]);

        const html = renderToStaticMarkup(await CampaignsPage({}));

        expect(html).toContain(">137<");
        expect(db.campaign.findMany.mock.calls[0][0].include).toEqual({ _count: { select: { leadList: true } } });
        expect(db.lead.groupBy.mock.calls[0][0].where).toMatchObject({ teamId: "t1", campaignId: { in: ["c1"] } });
    });
});
