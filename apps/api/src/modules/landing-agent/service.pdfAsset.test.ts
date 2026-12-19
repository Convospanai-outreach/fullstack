import { describe, expect, it, vi } from "vitest";

const { mockPrisma } = vi.hoisted(() => ({
    mockPrisma: {
        landingCampaign: { findFirst: vi.fn() },
        knowledgeItem: { findFirst: vi.fn(), findMany: vi.fn() },
        landingAsset: { create: vi.fn() },
    },
}));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));

import { landingAgentService } from "./service";

describe("addAsset from an uploaded PDF", () => {
    it("uses every chunk of the document, in order", async () => {
        const chunk = (content: string, chunkIndex: number) => ({ content, metadata: { documentId: "doc-1", chunkIndex } });
        mockPrisma.landingCampaign.findFirst.mockResolvedValue({ id: "c1" });
        mockPrisma.knowledgeItem.findFirst.mockResolvedValue({ id: "doc-1", knowledgeBaseId: "kb-1", ...chunk("first ", 0) });
        mockPrisma.knowledgeItem.findMany.mockResolvedValue([chunk("second", 1), chunk("first ", 0)]);

        await landingAgentService.addAsset({ teamId: "team-a", campaignId: "c1", pdfKnowledgeItemId: "doc-1" });

        expect(mockPrisma.landingAsset.create.mock.calls[0]![0].data.content).toBe("first second");
    });
});
