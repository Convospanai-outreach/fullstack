import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockEmbed } = vi.hoisted(() => ({ mockEmbed: vi.fn() }));

vi.mock("@/lib/db", () => ({
    prisma: {
        lead: { findFirst: vi.fn(), update: vi.fn() },
        organizationPolicy: { findUnique: vi.fn() },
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
    const lead = { id: "lead-1", teamId: "team-a", pipelineState: "WARM", hotAt: null as Date | null, intentScore: 0.2, enrichedData: {}, marketContext: {} };
    const signal = (strengthPercent: number) => ({ safeForAutomation: true, strengthPercent, intentScore: strengthPercent, companyName: "Acme", buyingStage: "DECISION", temperatureBand: "WARM" }) as never;
    const saved = (stage: Partial<typeof lead>) => vi.mocked(prisma.lead.findFirst).mockResolvedValue({ ...lead, ...stage } as never);
    /** The first write is the enrichment; a second one is the move. */
    const writes = () => vi.mocked(prisma.lead.update).mock.calls.map(([call]) => call);

    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(prisma.organizationPolicy.findUnique).mockResolvedValue(null);
    });

    it.each(["COLD", "WARM"])("lifts a %s lead to HOT, only over the stage it read, and logs why", async (pipelineState) => {
        saved({ pipelineState });

        await applyNetjanaEnrichmentToLead({ ...lead, pipelineState }, signal(90), {}, { queued: true });

        const [enrichment, move] = writes();
        expect(enrichment!.data).toHaveProperty("enrichedData.netjana.companyName", "Acme");
        expect(enrichment!.data).toMatchObject({ intentScore: 0.9, lastScoredAt: expect.any(Date) });
        for (const field of ["pipelineState", "pipelineStateChangedAt", "hotAt"]) expect(enrichment!.data).not.toHaveProperty(field);
        expect(move!.where).toEqual({ id: "lead-1", teamId: "team-a", pipelineState });
        expect(move!.data).toMatchObject({
            pipelineState: "HOT", pipelineStateChangedAt: expect.any(Date), hotAt: expect.any(Date),
            leadActivities: { create: { title: expect.stringMatching(/ to Hot: strong buying signal about the company$/), metadata: { cause: "SIGNAL" } } },
        });
    });

    it.each(["HOT", "MEETING_CONFIRMED", "CLOSED_WON", "CLOSED_LOST"])("does not move a lead that is in %s by now", async (pipelineState) => {
        saved({ pipelineState });

        await applyNetjanaEnrichmentToLead(lead, signal(90), {}, { queued: true });

        expect(writes()).toHaveLength(1);
    });

    it("keeps the date the lead first became HOT", async () => {
        saved({ hotAt: new Date("2026-06-01T00:00:00Z") });

        await applyNetjanaEnrichmentToLead(lead, signal(90), {}, { queued: true });

        expect(writes()[1]!.data).not.toHaveProperty("hotAt");
    });

    it("leaves the stage alone for a signal that is not hot", async () => {
        saved({});

        await applyNetjanaEnrichmentToLead(lead, signal(50), {}, { queued: false });

        expect(writes()).toHaveLength(1);
        expect(writes()[0]!.data).not.toHaveProperty("pipelineState");
    });

    it("with the stage rules on, saves the signal but leaves the stage and the score alone", async () => {
        saved({});
        vi.mocked(prisma.organizationPolicy.findUnique).mockResolvedValue({ usesStageRules: true } as never);

        await applyNetjanaEnrichmentToLead(lead, signal(90), {}, { queued: true });

        expect(writes()).toHaveLength(1);
        expect(writes()[0]!.data).toHaveProperty("enrichedData.netjana.companyName", "Acme");
        for (const field of ["pipelineState", "intentScore", "lastScoredAt"]) expect(writes()[0]!.data).not.toHaveProperty(field);
    });
});
