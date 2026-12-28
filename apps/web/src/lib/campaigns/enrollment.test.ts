import { beforeEach, describe, expect, it, vi } from "vitest";

const mockPrisma = vi.hoisted(() => ({
    campaignSequence: { findFirst: vi.fn(), update: vi.fn() },
    lead: { findMany: vi.fn() },
    sequenceEnrollment: { createMany: vi.fn() },
    agentMemory: { findFirst: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));

import { enrollCampaignLeads } from "./enrollment";

describe("enrollCampaignLeads - words the team never uses", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockPrisma.lead.findMany.mockResolvedValue([{ id: "lead-1" }]);
        mockPrisma.sequenceEnrollment.createMany.mockResolvedValue({ count: 1 });
        mockPrisma.agentMemory.findFirst.mockResolvedValue({ value: "synergy" });
    });
    const withBody = (body: string) => mockPrisma.campaignSequence.findFirst.mockResolvedValue({
        id: "seq-1", status: "DRAFT", senderMailboxIds: [], steps: [{ stepType: "EMAIL", stepOrder: 0, delayDays: 0, delayHours: 0, subject: "Hi", body }],
    });

    it("does not start a sequence that uses one", async () => {
        withBody("Pure synergy");
        expect(await enrollCampaignLeads("campaign-1", "team-1")).toMatchObject({ ok: false, code: "BANNED_WORDS", error: expect.stringContaining('message 1: "synergy"') });
        expect(mockPrisma.sequenceEnrollment.createMany).not.toHaveBeenCalled();
    });

    it("starts one that does not", async () => {
        withBody("Hello there");
        expect(await enrollCampaignLeads("campaign-1", "team-1")).toMatchObject({ ok: true, enrolled: 1 });
    });
});
