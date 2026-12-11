import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma } = vi.hoisted(() => ({
    mockPrisma: {
        landingCampaign: { findFirst: vi.fn(), findMany: vi.fn() },
        landingPage: { updateMany: vi.fn(), findUniqueOrThrow: vi.fn() },
        customDomain: { findFirst: vi.fn() },
        keywordTrigger: { groupBy: vi.fn() },
    },
}));

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/aiService", () => ({ aiService: {} }));
vi.mock("@/modules/learning/EventStore", () => ({ EventStore: { record: vi.fn() }, SystemEventType: {} }));
vi.mock("@/lib/governance/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/governance/guard", () => ({ enforcePolicy: vi.fn() }));
vi.mock("@/lib/outboxService", () => ({ OutboxService: { enqueue: vi.fn(), publishEvent: vi.fn() } }));
vi.mock("@/lib/blindIndexService", () => ({ BlindIndexService: { hash: vi.fn(), createBlindIndex: vi.fn() } }));
vi.mock("@/modules/governance/ApprovalService", () => ({ ApprovalService: { requestEntityApproval: vi.fn() } }));
vi.mock("./service/imageGenerationService", () => ({ imageGenerationService: { generateSectionImage: vi.fn() } }));

import { landingAgentService } from "./service";
import { setPageDomainSchema } from "./schemas";

function campaignWithPage(page: Record<string, unknown> = {}) {
    return { id: "lc-1", teamId: "team-1", pages: [{ id: "lp-1", slug: "spring-guide", status: "published", publishedAt: new Date(), ...page }] };
}

describe("landingAgentService.setPageDomain", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockPrisma.landingCampaign.findFirst.mockResolvedValue(campaignWithPage());
        mockPrisma.customDomain.findFirst.mockResolvedValue({ id: "cd-2" });
        mockPrisma.landingPage.updateMany.mockResolvedValue({ count: 1 });
        mockPrisma.landingPage.findUniqueOrThrow.mockResolvedValue({ id: "lp-1" });
    });

    it("ties the page to one of the team's active domains, even after it is published", async () => {
        const result = await landingAgentService.setPageDomain({ teamId: "team-1", campaignId: "lc-1", pageId: "lp-1", domain: "offers.acme.com" });

        expect(mockPrisma.customDomain.findFirst).toHaveBeenCalledWith({
            where: { teamId: "team-1", domain: "offers.acme.com", status: "active" },
            select: { id: true },
        });
        expect(mockPrisma.landingPage.updateMany).toHaveBeenCalledWith({ where: { id: "lp-1", teamId: "team-1" }, data: { customDomainId: "cd-2" } });
        expect(result).toEqual({ id: "lp-1", domain: "offers.acme.com" });
    });

    it("refuses a domain the team has not connected, or that is not active yet, before any write", async () => {
        mockPrisma.customDomain.findFirst.mockResolvedValue(null);

        const attempt = landingAgentService.setPageDomain({ teamId: "team-1", campaignId: "lc-1", pageId: "lp-1", domain: "other-team.com" });

        await expect(attempt).rejects.toMatchObject({ statusCode: 400 });
        expect(mockPrisma.landingPage.updateMany).not.toHaveBeenCalled();
    });

    it("clears the choice with null, so links fall back to the team's default domain", async () => {
        const result = await landingAgentService.setPageDomain({ teamId: "team-1", campaignId: "lc-1", pageId: "lp-1", domain: null });

        expect(mockPrisma.customDomain.findFirst).not.toHaveBeenCalled();
        expect(mockPrisma.landingPage.updateMany).toHaveBeenCalledWith({ where: { id: "lp-1", teamId: "team-1" }, data: { customDomainId: null } });
        expect(result).toEqual({ id: "lp-1", domain: null });
    });

    it("answers 404, not a server error, for a page that is not in the campaign", async () => {
        const attempt = landingAgentService.setPageDomain({ teamId: "team-1", campaignId: "lc-1", pageId: "lp-other", domain: null });

        await expect(attempt).rejects.toMatchObject({ statusCode: 404 });
        expect(mockPrisma.landingPage.updateMany).not.toHaveBeenCalled();
    });

    it("answers the domain message when the domain is removed between the check and the write", async () => {
        mockPrisma.landingPage.updateMany.mockRejectedValue(
            Object.assign(new Error("Foreign key constraint violated"), { code: "P2003", meta: { field_name: "LandingPage_customDomainId_fkey (index)" } }),
        );

        const attempt = landingAgentService.setPageDomain({ teamId: "team-1", campaignId: "lc-1", pageId: "lp-1", domain: "offers.acme.com" });

        await expect(attempt).rejects.toMatchObject({ statusCode: 400, message: expect.stringContaining("isn't connected and active") });
    });

    it("leaves other database errors alone", async () => {
        mockPrisma.landingPage.updateMany.mockRejectedValue(Object.assign(new Error("connection lost"), { code: "P1001" }));

        await expect(landingAgentService.setPageDomain({ teamId: "team-1", campaignId: "lc-1", pageId: "lp-1", domain: "offers.acme.com" })).rejects.toThrow(
            "connection lost",
        );
    });

    it("looks the campaign up within the team only", async () => {
        mockPrisma.landingCampaign.findFirst.mockResolvedValue(null);

        await expect(landingAgentService.setPageDomain({ teamId: "team-2", campaignId: "lc-1", pageId: "lp-1", domain: null })).rejects.toThrow();
        expect(mockPrisma.landingCampaign.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "lc-1", teamId: "team-2" } }));
        expect(mockPrisma.landingPage.updateMany).not.toHaveBeenCalled();
    });
});

describe("landingAgentService.listCampaigns page domain", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockPrisma.keywordTrigger.groupBy.mockResolvedValue([]);
    });

    function listedPage(customDomain: { domain: string; status: string } | null) {
        return [{ id: "lc-1", name: "Guide", updatedAt: new Date(), _count: { wireframeOptions: 0, leads: 0 }, pages: [{ id: "lp-1", slug: "spring-guide", title: null, status: "draft", updatedAt: new Date(), draftRenderedJson: null, customDomain }] }];
    }

    it("returns the page's chosen domain while it is active", async () => {
        mockPrisma.landingCampaign.findMany.mockResolvedValue(listedPage({ domain: "offers.acme.com", status: "active" }));

        const [campaign] = await landingAgentService.listCampaigns("team-1");

        expect(campaign!.pages[0]).toMatchObject({ domain: "offers.acme.com" });
        expect(campaign!.pages[0]).not.toHaveProperty("customDomain");
    });

    it("returns no domain when the chosen one is no longer active", async () => {
        mockPrisma.landingCampaign.findMany.mockResolvedValue(listedPage({ domain: "offers.acme.com", status: "invalid" }));

        const [campaign] = await landingAgentService.listCampaigns("team-1");

        expect(campaign!.pages[0]).toMatchObject({ domain: null });
    });
});

describe("setPageDomainSchema", () => {
    it("lower-cases and trims a domain", () => {
        expect(setPageDomainSchema.parse({ domain: "  Offers.Acme.com " })).toEqual({ domain: "offers.acme.com" });
    });

    it("accepts null to clear the choice", () => {
        expect(setPageDomainSchema.parse({ domain: null })).toEqual({ domain: null });
    });

    it("refuses a missing or empty domain", () => {
        expect(setPageDomainSchema.safeParse({}).success).toBe(false);
        expect(setPageDomainSchema.safeParse({ domain: "" }).success).toBe(false);
    });
});
