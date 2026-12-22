import { describe, expect, it, vi } from "vitest";

const { mockEmbed } = vi.hoisted(() => ({ mockEmbed: vi.fn() }));

vi.mock("@/lib/db", () => ({
    prisma: {
        lead: { findFirst: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
        knowledgeBase: { findFirst: vi.fn() },
        knowledgeItem: { findMany: vi.fn(), create: vi.fn(), update: vi.fn() },
        $executeRawUnsafe: vi.fn(),
    },
}));
vi.mock("@/modules/rag/service/vectorStore", () => ({ embedKnowledgeItem: mockEmbed }));
vi.mock("@/lib/queue", () => ({ JobQueue: {} }));
vi.mock("@/lib/crm/leadDataSource", () => ({ recordLeadDataSource: vi.fn() }));
vi.mock("@/modules/inbox/replySubsequenceService", () => ({ onLeadHumanAction: vi.fn() }));

import { prisma } from "@/lib/db";
import { applyNetjanaEnrichmentToLead, findLeadForSignal, upsertIntelKnowledgeItem } from "./netjanaIntelService";

describe("findLeadForSignal", () => {
    it("matches the company name literally, with _ and % escaped", async () => {
        vi.mocked(prisma.lead.findFirst).mockResolvedValue({ id: "lead-1" } as never);

        await findLeadForSignal("team-a", { companyName: "A_B 100% Ltd" } as never);

        expect(prisma.lead.findFirst).toHaveBeenCalledWith({
            where: { teamId: "team-a", company: { equals: String.raw`A\_B 100\% Ltd`, mode: "insensitive" } },
        });
    });
});

describe("upsertIntelKnowledgeItem", () => {
    it("does not embed again when the text is unchanged", async () => {
        const signal = { trustedForKnowledge: true, companyName: "Acme", signalId: "s1", strengthPercent: 70, whyNow: "hiring", keywords: [], evidence: [] } as never;
        vi.mocked(prisma.knowledgeBase.findFirst).mockResolvedValue({ id: "kb-1" } as never);
        vi.mocked(prisma.knowledgeItem.findMany).mockResolvedValue([]);
        vi.mocked(prisma.knowledgeItem.create).mockResolvedValue({ id: "item-1" } as never);
        await upsertIntelKnowledgeItem("team-a", signal);
        const { content } = vi.mocked(prisma.knowledgeItem.create).mock.calls[0]![0].data;
        mockEmbed.mockClear();
        vi.mocked(prisma.knowledgeItem.findMany).mockResolvedValue([{ id: "item-1", content, metadata: { signalId: "s1" } }] as never);
        vi.mocked(prisma.knowledgeItem.update).mockResolvedValue({ id: "item-1" } as never);

        await upsertIntelKnowledgeItem("team-a", signal);

        expect(mockEmbed).not.toHaveBeenCalled();
    });

    it("drops the old vector when the text changes", async () => {
        vi.mocked(prisma.knowledgeBase.findFirst).mockResolvedValue({ id: "kb-1" } as never);
        vi.mocked(prisma.knowledgeItem.findMany).mockResolvedValue([{ id: "item-1", content: "old text", metadata: { signalId: "s1" } }] as never);
        vi.mocked(prisma.knowledgeItem.update).mockResolvedValue({ id: "item-1" } as never);

        await upsertIntelKnowledgeItem("team-a", { trustedForKnowledge: true, companyName: "Acme", signalId: "s1", strengthPercent: 70, whyNow: "hiring", keywords: [], evidence: [] } as never);

        expect(prisma.$executeRawUnsafe).toHaveBeenCalledWith(expect.stringContaining("embedding = NULL"), "item-1");
        expect(mockEmbed).toHaveBeenCalledWith("item-1", "team-a", expect.stringContaining("Acme"));
    });

    it("embeds the signal it saves", async () => {
        vi.mocked(prisma.knowledgeBase.findFirst).mockResolvedValue({ id: "kb-1" } as never);
        vi.mocked(prisma.knowledgeItem.findMany).mockResolvedValue([]);
        vi.mocked(prisma.knowledgeItem.create).mockResolvedValue({ id: "item-1" } as never);

        await upsertIntelKnowledgeItem("team-a", { trustedForKnowledge: true, companyName: "Acme", signalId: "s1", strengthPercent: 70, whyNow: "hiring", keywords: [], evidence: [] } as never);

        expect(mockEmbed).toHaveBeenCalledWith("item-1", "team-a", expect.stringContaining("Acme"));
    });
});

describe("applyNetjanaEnrichmentToLead", () => {
    const lead = { id: "lead-1", teamId: "team-a", pipelineState: "CLOSED_WON", hotAt: null, enrichedData: {}, marketContext: {} };
    const signal = (strengthPercent: number) => ({ safeForAutomation: true, strengthPercent, intentScore: strengthPercent, companyName: "Acme", buyingStage: "DECISION", temperatureBand: "WARM" }) as never;

    it("lifts only a COLD or WARM lead to HOT, checked in the write itself", async () => {
        vi.clearAllMocks();

        await applyNetjanaEnrichmentToLead(lead, signal(90), {}, { queued: true });

        expect(prisma.lead.updateMany).toHaveBeenCalledExactlyOnceWith({
            where: { id: "lead-1", pipelineState: { in: ["COLD", "WARM"] } },
            data: { pipelineState: "HOT", pipelineStateChangedAt: expect.any(Date), hotAt: expect.any(Date) },
        });
        const { data } = vi.mocked(prisma.lead.update).mock.calls[0]![0];
        expect(data).toHaveProperty("enrichedData.netjana.companyName", "Acme");
        for (const field of ["pipelineState", "pipelineStateChangedAt", "hotAt"]) expect(data).not.toHaveProperty(field);
    });

    it("keeps the date the lead first became HOT", async () => {
        vi.clearAllMocks();
        const hotAt = new Date("2026-06-01T00:00:00Z");

        await applyNetjanaEnrichmentToLead({ ...lead, hotAt }, signal(90), {}, { queued: true });

        expect(vi.mocked(prisma.lead.updateMany).mock.calls[0]![0].data).toMatchObject({ hotAt });
    });

    it("leaves the stage alone for a signal that is not hot", async () => {
        vi.clearAllMocks();

        await applyNetjanaEnrichmentToLead(lead, signal(50), {}, { queued: false });

        expect(prisma.lead.updateMany).not.toHaveBeenCalled();
        expect(vi.mocked(prisma.lead.update).mock.calls[0]![0].data).not.toHaveProperty("pipelineState");
    });
});
