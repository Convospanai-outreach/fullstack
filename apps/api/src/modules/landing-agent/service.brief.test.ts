import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma } = vi.hoisted(() => ({
    mockPrisma: {
        landingCampaign: { findFirst: vi.fn(), findMany: vi.fn(), findUniqueOrThrow: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
        landingPage: { update: vi.fn(), updateMany: vi.fn(), findUniqueOrThrow: vi.fn() },
        landingExperimentVariant: { findFirst: vi.fn().mockResolvedValue(null) },
        keywordTrigger: { groupBy: vi.fn() },
        agentMemory: { findMany: vi.fn(async () => [] as { key: string; value: string }[]) },
        landingWireframeOption: { deleteMany: vi.fn(), create: vi.fn(), createMany: vi.fn(), findMany: vi.fn(async () => []) },
        $transaction: vi.fn(async (work: unknown) => (typeof work === "function" ? work(mockPrisma) : Promise.all(work as Promise<unknown>[]))),
    },
}));

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/aiService", () => ({ aiService: { askAI: vi.fn(), generateImage: vi.fn() } }));
vi.mock("@/modules/learning/EventStore", () => ({ EventStore: { record: vi.fn() }, SystemEventType: {} }));
vi.mock("@/lib/governance/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/governance/guard", () => ({ enforcePolicy: vi.fn() }));
vi.mock("@/lib/outboxService", () => ({ OutboxService: { enqueue: vi.fn(), publishEvent: vi.fn() } }));
vi.mock("@/lib/blindIndexService", () => ({ BlindIndexService: { hash: vi.fn(), createBlindIndex: vi.fn() } }));
vi.mock("@/modules/governance/ApprovalService", () => ({ ApprovalService: { requestEntityApproval: vi.fn() } }));
vi.mock("./service/imageGenerationService", () => ({ imageGenerationService: { generateSectionImage: vi.fn() } }));

import { landingAgentService } from "./service";
import { aiService } from "@/lib/aiService";

describe("landingAgentService.generateBrief grounding", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockPrisma.landingCampaign.findFirst.mockResolvedValue({
            id: "c1", teamId: "t1", name: "Acme", prompt: "We help dental clinics book more patients.",
            framework: "PAS", assets: [], wireframeOptions: [], pages: [], icp: null,
        });
        mockPrisma.landingCampaign.updateMany.mockResolvedValue({ count: 1 });
        mockPrisma.landingCampaign.findUniqueOrThrow.mockResolvedValue({});
    });

    it("writes the brief and the page options from the team's selling points, and keeps their numbers", async () => {
        mockPrisma.agentMemory.findMany.mockResolvedValue([{ key: "value_propositions", value: "Bookings go up 25% in a month" }]);
        (aiService.askAI as any).mockResolvedValue(JSON.stringify({ challenge: "Empty chairs.", solution: "We fill them.", benefit: "Bookings go up 25% in a month.", audience: [], proofPoints: ["Bookings go up 25% in a month", "Up 340%"] }));
        const brief = await landingAgentService.generateBrief({ teamId: "t1", campaignId: "c1" });
        expect(brief.benefit).toContain("25%");
        expect(brief.proofPoints).toEqual(["Bookings go up 25% in a month"]);
        await landingAgentService.generateWireframes({ teamId: "t1", campaignId: "c1" }).catch(() => undefined);
        const prompts = (aiService.askAI as any).mock.calls.map((c: any[]) => c[0]);
        expect(prompts).toHaveLength(2);
        for (const prompt of prompts) expect(prompt).toContain("Bookings go up 25% in a month");
        mockPrisma.agentMemory.findMany.mockResolvedValue([]);
    });

    it("drops invented numbers and links from audience and proof points, not only from the three text fields", async () => {
        (aiService.askAI as any).mockResolvedValue(JSON.stringify({
            challenge: "Clinics lose patients.", solution: "We help clinics book patients.", benefit: "More booked patients.",
            audience: ["Dental clinics", "Clinics with 4500 locations"],
            proofPoints: ["Raised bookings 340%", "Visit https://invented.example/case", "Built for dental clinics"],
        }));
        const brief = await landingAgentService.generateBrief({ teamId: "t1", campaignId: "c1" });
        expect(brief.audience).toEqual(["Dental clinics"]);
        expect(brief.proofPoints).toEqual(["Built for dental clinics"]);
    });
});
