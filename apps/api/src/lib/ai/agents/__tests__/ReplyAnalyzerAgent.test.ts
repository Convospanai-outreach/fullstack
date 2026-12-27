import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockAskAI, mockClassifyReply, mockPrisma, mockGetGuidanceForLead, mockSaveMemory } = vi.hoisted(() => ({
    mockSaveMemory: vi.fn(),
    mockAskAI: vi.fn(),
    mockClassifyReply: vi.fn(),
    mockPrisma: {
        lead: { findFirst: vi.fn(), update: vi.fn() },
        replyTracker: { create: vi.fn() },
        leadActivity: { upsert: vi.fn() },
    },
    mockGetGuidanceForLead: vi.fn(),
}));

vi.mock("@/lib/aiService", () => ({ aiService: { askAI: mockAskAI } }));
vi.mock("@/lib/ai/jev", () => ({ classifyReply: mockClassifyReply }));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/ai/SovereignFirewall", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/lib/ai/SovereignFirewall")>();
    return {
        SovereignFirewall: {
            mask: vi.fn(async (text: string) => ({ safeContext: text, tokenMap: new Map() })),
            maskKnownNames: vi.fn((...args: Parameters<typeof actual.SovereignFirewall.maskKnownNames>) => actual.SovereignFirewall.maskKnownNames(...args)),
            unmaskAsync: vi.fn(async (text: string) => text),
        },
    };
});
vi.mock("@/modules/learning/learningService", () => ({ LearningService: { saveMemory: mockSaveMemory } }));
vi.mock("@/modules/crystal-knows/service/crystalService", () => ({
    CrystalService: { getGuidanceForLead: mockGetGuidanceForLead },
}));

import { ReplyAnalyzerAgent } from "../ReplyAnalyzerAgent";
import { SovereignFirewall } from "@/lib/ai/SovereignFirewall";

const classified = (classification: string, confidence = 0.8) => ({ classification, confidence, reasoning: "r" });

describe("ReplyAnalyzerAgent personality guidance", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockClassifyReply.mockResolvedValue(classified("QUESTION"));
        mockAskAI.mockResolvedValue("Hi");
    });

    it("injects the lead's stored guidance into the draft prompt, scoped to the lead's team", async () => {
        const lead = { teamId: "team-1", enrichedData: { crystalKnows: { guidance: { prompt: "Be direct." } } } };
        mockPrisma.lead.findFirst.mockResolvedValue(lead);
        mockGetGuidanceForLead.mockResolvedValue("Be direct.");

        await ReplyAnalyzerAgent.analyzeAndTrack("Re: hi", "How does it work?", "lead-1", "a@b.com", "msg-1", "team-1");

        expect(mockGetGuidanceForLead).toHaveBeenCalledWith("team-1", lead, expect.any(String));
        expect(mockAskAI.mock.calls[0][0]).toContain("PERSONALITY GUIDANCE (DISC)");
        expect(mockAskAI.mock.calls[0][0]).toContain("Be direct.");
    });

    it("omits the section when there is no guidance, and still drafts if the lookup throws", async () => {
        mockPrisma.lead.findFirst.mockResolvedValue({ teamId: "team-1", enrichedData: null });
        mockGetGuidanceForLead.mockResolvedValueOnce("");
        await ReplyAnalyzerAgent.analyzeAndTrack("Re: hi", "Q?", "lead-1", "a@b.com", "msg-1", "team-1");
        expect(mockAskAI.mock.calls[0][0]).not.toContain("PERSONALITY GUIDANCE");

        mockGetGuidanceForLead.mockRejectedValueOnce(new Error("boom"));
        const result = await ReplyAnalyzerAgent.analyzeAndTrack("Re: hi", "Q?", "lead-1", "a@b.com", "msg-1", "team-1");
        expect(result.classification).toBe("QUESTION");
        expect(mockAskAI.mock.calls[1][0]).not.toContain("PERSONALITY GUIDANCE");
    });
});

describe("ReplyAnalyzerAgent classification and draft", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockPrisma.lead.findFirst.mockResolvedValue({ teamId: "team-1", enrichedData: null });
        mockGetGuidanceForLead.mockResolvedValue("");
        mockAskAI.mockResolvedValue("Hi");
    });

    it.each([
        ["INTERESTED", "suggest one next step"],
        ["QUESTION", "Answer the question first"],
    ])("uses the %s playbook path to create a reviewable draft", async (classification, instruction) => {
        mockClassifyReply.mockResolvedValue(classified(classification));

        await ReplyAnalyzerAgent.analyzeAndTrack("Re: proposal", "Can we talk?", "lead-1", "a@b.com", "msg-1", "team-1", {
            name: "Proposal follow-up", goal: "Help the customer make a decision.",
        });

        expect(mockAskAI.mock.calls[0]?.[0]).toContain(instruction);
        expect(mockAskAI.mock.calls[0]?.[0]).toContain("Help the customer make a decision.");
        expect(mockPrisma.replyTracker.create).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({ status: "PENDING_REVIEW", replyDraft: "Hi" }),
        }));
    });

    it("classifies the masked reply with Jev for the lead's team", async () => {
        mockClassifyReply.mockResolvedValue(classified("NOT_INTERESTED", 0.9));
        const result = await ReplyAnalyzerAgent.analyzeAndTrack("Re: hi", "No thanks", "lead-1", "a@b.com", "msg-1", "team-1");

        expect(mockClassifyReply).toHaveBeenCalledWith({ subject: "Re: hi", body: "No thanks" }, "team-1");
        expect(result).toMatchObject({ classification: "NOT_INTERESTED", confidence: 0.9, suggestedAction: "PAUSE_CAMPAIGN" });
    });

    it("replaces the lead's own name and company before classifying", async () => {
        mockPrisma.lead.findFirst.mockResolvedValue({ teamId: "team-1", enrichedData: null, fullName: "Jane Doe", company: "Acme Robotics" });
        mockClassifyReply.mockResolvedValue(classified("NOT_INTERESTED", 0.9));
        await ReplyAnalyzerAgent.analyzeAndTrack("Re: Acme Robotics", "No thanks. Jane Doe, Acme Robotics", "lead-1", "a@b.com", "msg-1", "team-1");

        const sent = JSON.stringify(mockClassifyReply.mock.calls[0][0]);
        expect(sent).not.toMatch(/Jane|Doe|Acme|Robotics/);
        expect(sent).toContain("No thanks.");
    });

    it("asks for local masking to be applied when the Edge Node is down", async () => {
        mockClassifyReply.mockResolvedValue(classified("NOT_INTERESTED", 0.9));
        await ReplyAnalyzerAgent.analyzeAndTrack("Re: hi", "mail me at a@b.com", "lead-1", "a@b.com", "msg-1", "team-1");

        const calls = vi.mocked(SovereignFirewall.mask).mock.calls;
        expect(calls).toHaveLength(2);
        for (const call of calls) expect(call[2]).toEqual({ alwaysMask: true, teamId: "team-1" });
    });

    it.each([
        ["INTERESTED", "SCHEDULE_MEETING"],
        ["QUESTION", "SENT_REPLY"],
    ])("drafts a response for %s, billed to the lead's team", async (classification, action) => {
        mockClassifyReply.mockResolvedValue(classified(classification));
        const result = await ReplyAnalyzerAgent.analyzeAndTrack("s", "b", "lead-1", "a@b.com", "msg-1", "team-1");

        expect(result).toMatchObject({ suggestedAction: action, draftResponse: "Hi" });
        expect(mockAskAI.mock.calls.map((call) => [call[1], call[2].taskType])).toEqual([["team-1", "REPLY_DRAFT"], ["team-1", "REPLY_NOTE"]]);
    });

    it.each(["NOT_INTERESTED", "OOO", "DNC"])("drafts nothing for %s", async (classification) => {
        mockClassifyReply.mockResolvedValue(classified(classification));
        const result = await ReplyAnalyzerAgent.analyzeAndTrack("s", "b", "lead-1", "a@b.com", "msg-1", "team-1");

        expect(result.draftResponse).toBeUndefined();
        expect(mockAskAI.mock.calls.filter((call) => call[2].taskType === "REPLY_DRAFT")).toEqual([]);
        expect(mockPrisma.replyTracker.create.mock.calls[0][0].data.replyDraft).toBeNull();
    });
});

describe("ReplyAnalyzerAgent is classify-and-store only", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockPrisma.lead.findFirst.mockResolvedValue({ teamId: "team-1", enrichedData: null });
        mockGetGuidanceForLead.mockResolvedValue("");
        mockAskAI.mockResolvedValue("Hi");
    });

    it.each(["DNC", "OOO", "INTERESTED"])("a high-confidence %s changes no lead, writes no memory, and stays PENDING_REVIEW", async (classification) => {
        mockClassifyReply.mockResolvedValue(classified(classification, 0.99));

        const result = await ReplyAnalyzerAgent.analyzeAndTrack("Re: hi", "stop emailing me", "lead-1", "a@b.com", "msg-1", "team-1");

        expect(result.classification).toBe(classification);
        expect(mockPrisma.lead.update).not.toHaveBeenCalled();
        expect(mockSaveMemory).not.toHaveBeenCalled();
        expect(mockPrisma.replyTracker.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ leadId: "lead-1", emailId: "msg-1", aiClassification: classification, aiConfidence: 0.99, aiReasoning: "r", status: "PENDING_REVIEW" }),
        });
        expect(mockPrisma.replyTracker.create.mock.calls[0][0].data).not.toHaveProperty("actionTaken");
    });

    it("refuses a lead outside the team before any AI call or write", async () => {
        mockPrisma.lead.findFirst.mockResolvedValue(null);

        await expect(ReplyAnalyzerAgent.analyzeAndTrack("s", "b", "foreign-lead", "a@b.com", "msg-1", "team-1")).rejects.toThrow("Lead not found");
        expect(mockPrisma.lead.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "foreign-lead", teamId: "team-1" } }));
        expect(mockClassifyReply).not.toHaveBeenCalled();
        expect(mockAskAI).not.toHaveBeenCalled();
        expect(mockPrisma.replyTracker.create).not.toHaveBeenCalled();
    });

    it("stores nothing when the classification or the draft fails", async () => {
        mockClassifyReply.mockRejectedValueOnce(new Error("jev down"));
        await expect(ReplyAnalyzerAgent.analyzeAndTrack("s", "b", "lead-1", "a@b.com", "msg-1", "team-1")).rejects.toThrow("jev down");

        mockClassifyReply.mockResolvedValueOnce(classified("QUESTION"));
        mockAskAI.mockRejectedValueOnce(new Error("provider down"));
        await expect(ReplyAnalyzerAgent.analyzeAndTrack("s", "b", "lead-1", "a@b.com", "msg-1", "team-1")).rejects.toThrow("provider down");
        expect(mockPrisma.replyTracker.create).not.toHaveBeenCalled();
    });
});

describe("ReplyAnalyzerAgent AI note on the lead", () => {
    const run = () => ReplyAnalyzerAgent.analyzeAndTrack("Re: hi", "We already use another tool.", "lead-1", "a@b.com", "msg-1", "team-1");

    beforeEach(() => {
        vi.clearAllMocks();
        mockPrisma.lead.findFirst.mockResolvedValue({ teamId: "team-1", enrichedData: null });
        mockGetGuidanceForLead.mockResolvedValue("");
        mockClassifyReply.mockResolvedValue(classified("NOT_INTERESTED", 0.9));
        mockAskAI.mockResolvedValue("  They already use another tool.  ");
    });

    it("saves one note per reply, on the lead's timeline and not as a message", async () => {
        await run();

        expect(mockAskAI).toHaveBeenCalledWith(expect.stringContaining("We already use another tool."), "team-1", expect.objectContaining({ taskType: "REPLY_NOTE" }));
        expect(mockPrisma.leadActivity.upsert).toHaveBeenCalledWith({
            where: { id: "ai-note:msg-1" },
            update: {},
            create: {
                id: "ai-note:msg-1", leadId: "lead-1", channel: "EMAIL", type: "AI_NOTE",
                title: "AI note on their reply", notes: "They already use another tool.",
            },
        });
    });

    it.each(["DNC", "OOO"])("writes no note for %s, so no credits are spent", async (classification) => {
        mockClassifyReply.mockResolvedValue(classified(classification));
        await run();
        expect(mockAskAI).not.toHaveBeenCalled();
        expect(mockPrisma.leadActivity.upsert).not.toHaveBeenCalled();
    });

    it("keeps the classification when the note fails", async () => {
        mockAskAI.mockRejectedValue(new Error("insufficient credits"));
        await expect(run()).resolves.toMatchObject({ classification: "NOT_INTERESTED" });
        expect(mockPrisma.replyTracker.create).toHaveBeenCalled();
        expect(mockPrisma.leadActivity.upsert).not.toHaveBeenCalled();
    });
});
