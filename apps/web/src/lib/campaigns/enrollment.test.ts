import { beforeEach, describe, expect, it, vi } from "vitest";

const mockPrisma = vi.hoisted(() => ({
    campaignSequence: { findFirst: vi.fn(), update: vi.fn() },
    lead: { findMany: vi.fn() },
    sequenceEnrollment: { createMany: vi.fn() },
    agentMemory: { findFirst: vi.fn() },
    sequenceStep: { findMany: vi.fn() },
    $transaction: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));

import { enrollCampaignLeads } from "./enrollment";

describe("enrollCampaignLeads - words the team never uses", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockPrisma.$transaction.mockImplementation((work: (tx: typeof mockPrisma) => unknown) => work(mockPrisma));
        mockPrisma.campaignSequence.findFirst.mockResolvedValue({ id: "seq-1" });
        mockPrisma.campaignSequence.update.mockResolvedValue({ id: "seq-1", status: "DRAFT", senderMailboxIds: [] });
        mockPrisma.lead.findMany.mockResolvedValue([{ id: "lead-1" }]);
        mockPrisma.sequenceEnrollment.createMany.mockResolvedValue({ count: 1 });
        mockPrisma.agentMemory.findFirst.mockResolvedValue({ value: "synergy" });
    });
    // What is there once the start holds the lock.
    const steps = (...found: Record<string, unknown>[]) => mockPrisma.sequenceStep.findMany.mockResolvedValue(
        found.map((step, stepOrder) => ({ stepType: "EMAIL", stepOrder, delayDays: 0, delayHours: 0, subject: "Hi", body: "Hello there", ...step })),
    );

    it("does not start a sequence that uses one", async () => {
        steps({ body: "Pure synergy" });
        expect(await enrollCampaignLeads("campaign-1", "team-1")).toMatchObject({ ok: false, code: "BANNED_WORDS", error: expect.stringContaining('message 1: "synergy"') });
        expect(mockPrisma.sequenceEnrollment.createMany).not.toHaveBeenCalled();
    });

    it("does not start one that uses one while no lead is assigned either", async () => {
        steps({ body: "Pure synergy" });
        mockPrisma.lead.findMany.mockResolvedValue([]);
        expect(await enrollCampaignLeads("campaign-1", "team-1")).toMatchObject({ ok: false, code: "BANNED_WORDS" });
    });

    it("reads the steps only after locking the sequence, and leaves it a draft when it refuses", async () => {
        steps({ body: "Pure synergy" });
        await enrollCampaignLeads("campaign-1", "team-1");
        expect(mockPrisma.campaignSequence.update.mock.invocationCallOrder[0]!).toBeLessThan(mockPrisma.sequenceStep.findMany.mock.invocationCallOrder[0]!);
        expect(mockPrisma.campaignSequence.update.mock.calls.map(([call]) => call.data)).toEqual([{ updatedAt: expect.any(Date) }]);
    });

    it("refuses steps that were removed or changed to an unsupported type before it got the lock", async () => {
        steps();
        expect(await enrollCampaignLeads("campaign-1", "team-1")).toMatchObject({ ok: false, code: "NO_SEQUENCE" });
        steps({ stepType: "SMS" });
        expect(await enrollCampaignLeads("campaign-1", "team-1")).toMatchObject({ ok: false, code: "UNSUPPORTED_STEP" });
        expect(mockPrisma.sequenceEnrollment.createMany).not.toHaveBeenCalled();
    });

    it("starts one that does not, and marks it active", async () => {
        steps({});
        expect(await enrollCampaignLeads("campaign-1", "team-1")).toMatchObject({ ok: true, enrolled: 1 });
        expect(mockPrisma.campaignSequence.update).toHaveBeenLastCalledWith({ where: { id: "seq-1" }, data: { status: "ACTIVE" } });
    });
});
