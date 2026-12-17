import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma } = vi.hoisted(() => ({
    mockPrisma: {
        lead: { updateMany: vi.fn(), count: vi.fn(), findMany: vi.fn().mockResolvedValue([]), update: vi.fn() },
        campaign: { update: vi.fn(), findUnique: vi.fn().mockResolvedValue({ icpId: null }) },
        iCP: { findFirst: vi.fn() },
        activity: { create: vi.fn() },
        $executeRaw: vi.fn((strings: string[], ...values: unknown[]) => Promise.resolve({ sql: strings.join("?"), values })),
        $transaction: vi.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
    },
}));

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/sequenceService", () => ({ SequenceService: { startSequence: vi.fn() } }));

import { CampaignService } from "./campaignService";

describe("CampaignService.addLeadsToCampaign - cross-tenant scoping", () => {
    beforeEach(() => vi.clearAllMocks());

    it("scopes the lead update to the caller's teamId, not just the lead IDs", async () => {
        mockPrisma.lead.count.mockResolvedValue(2);
        mockPrisma.campaign.update.mockResolvedValue({});
        mockPrisma.activity.create.mockResolvedValue({});

        await CampaignService.addLeadsToCampaign("campaign-1", ["lead-a", "lead-from-other-team"], "team-1");

        expect(mockPrisma.lead.updateMany).toHaveBeenCalledWith({
            where: { id: { in: ["lead-a", "lead-from-other-team"] }, teamId: "team-1" },
            data: { campaignId: "campaign-1" },
        });
    });
});

describe("CampaignService.addLeadsToCampaign - ICP fit scoring", () => {
    beforeEach(() => vi.clearAllMocks());

    it("scores each attached lead against the campaign's ICP and persists icpFitScore", async () => {
        mockPrisma.campaign.findUnique.mockResolvedValue({ icpId: "icp-1" });
        mockPrisma.iCP.findFirst.mockResolvedValue({ id: "icp-1", criteria: { jobTitles: ["VP Sales"] } });
        mockPrisma.lead.findMany.mockResolvedValue([
            { id: "lead-a", jobTitle: "VP Sales", enrichedData: null },
        ]);
        mockPrisma.lead.count.mockResolvedValue(1);
        mockPrisma.campaign.update.mockResolvedValue({});
        mockPrisma.activity.create.mockResolvedValue({});

        await CampaignService.addLeadsToCampaign("campaign-1", ["lead-a"], "team-1");

        expect(mockPrisma.lead.updateMany).toHaveBeenCalledWith({ where: { id: { in: ["lead-a"] }, teamId: "team-1" }, data: { campaignId: "campaign-1" } });
        // The fit is merged into enrichedData in the database, so enrichment written meanwhile is kept.
        const write = mockPrisma.$executeRaw.mock.calls[0]!;
        expect((write[0] as string[]).join("?")).toMatch(/jsonb_set\(/);
        expect(write).toContain(100);
        expect(write).toContain("lead-a");
        expect(JSON.parse(write.find((v) => typeof v === "string" && v.startsWith("{")) as string)).toMatchObject({ fit: 100, known: 1, specified: 1 });
        expect(mockPrisma.lead.update).not.toHaveBeenCalled();
        expect(mockPrisma.iCP.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "icp-1", teamId: "team-1" } }));
    });

    it("clears the fit an earlier ICP left when the campaign has no ICP", async () => {
        mockPrisma.campaign.findUnique.mockResolvedValue({ icpId: null });
        mockPrisma.lead.count.mockResolvedValue(1);
        mockPrisma.campaign.update.mockResolvedValue({});
        mockPrisma.activity.create.mockResolvedValue({});

        await CampaignService.addLeadsToCampaign("campaign-1", ["lead-a"], "team-1");

        const write = mockPrisma.$executeRaw.mock.calls[0]!;
        expect((write[0] as string[]).join("?")).toContain("- 'icpFit'");
        expect(write).toContainEqual(["lead-a"]);
    });
});
