import { beforeEach, describe, expect, it, vi } from "vitest";

// A fit write affects no row when the lead changed after it was read.
const { db } = vi.hoisted(() => ({
    db: {
        iCP: { findFirst: vi.fn(), findUnique: vi.fn() },
        campaign: { findUnique: vi.fn(), update: vi.fn() },
        lead: { findMany: vi.fn(), updateMany: vi.fn(), count: vi.fn() },
        activity: { create: vi.fn() },
        $executeRaw: vi.fn(),
        $queryRaw: vi.fn(),
        $transaction: vi.fn(),
    },
}));
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/sequenceService", () => ({ SequenceService: { startSequence: vi.fn() } }));

import { refitMovedLeads } from "@/lib/icpScoring";
import { CampaignService } from "@/lib/campaignService";

const icp = { id: "icp-1", criteria: {} };

beforeEach(() => {
    vi.resetAllMocks();
    db.iCP.findFirst.mockResolvedValue(icp);
    db.iCP.findUnique.mockResolvedValue(icp);
    db.campaign.findUnique.mockResolvedValue({ icpId: "icp-1" });
    db.lead.findMany.mockResolvedValue([{ id: "lead-1" }, { id: "lead-2" }]);
});

describe("web: a turned-down fit write", () => {
    it("is read and scored once more with its row locked", async () => {
        db.$transaction.mockResolvedValueOnce([1, 0]).mockImplementationOnce(async (run: (tx: typeof db) => unknown) => run(db));
        await refitMovedLeads(db as never, "team-1", "icp-1", ["lead-1", "lead-2"]);
        expect(db.$transaction).toHaveBeenCalledTimes(2);
        expect(db.lead.findMany.mock.calls[1]![0].where.id).toEqual({ in: ["lead-2"] });
        expect((db.$queryRaw.mock.calls[0]![0] as string[]).join("?")).toContain("FOR UPDATE");
        expect(db.$queryRaw.mock.invocationCallOrder[0]!).toBeLessThan(db.lead.findMany.mock.invocationCallOrder[1]!);
    });

    it("is retried after leads are added to a campaign", async () => {
        db.$transaction.mockResolvedValueOnce([{ count: 2 }, 0, 1]).mockImplementationOnce(async (run: (tx: typeof db) => unknown) => run(db));
        await CampaignService.addLeadsToCampaign("campaign-1", ["lead-1", "lead-2"], "team-1");
        expect(db.lead.findMany.mock.calls[1]![0].where.id).toEqual({ in: ["lead-1"] });
    });

    it("does not fail the request when the retry fails, as the leads have already moved", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        db.$transaction.mockResolvedValueOnce([{ count: 2 }, 0, 1]).mockRejectedValueOnce(new Error("db"));
        await expect(CampaignService.addLeadsToCampaign("campaign-1", ["lead-1", "lead-2"], "team-1")).resolves.toBeUndefined();
        expect(db.$transaction).toHaveBeenCalledTimes(2);
    });
});
