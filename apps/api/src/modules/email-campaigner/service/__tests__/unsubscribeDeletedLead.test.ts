import { describe, expect, it, vi } from "vitest";

const { mockPrisma, tx } = vi.hoisted(() => {
    const tx = {
        email: { updateMany: vi.fn() },
        suppressionEntry: { upsert: vi.fn() },
        lead: { findMany: vi.fn().mockResolvedValue([]), updateMany: vi.fn() },
        message: { findMany: vi.fn().mockResolvedValue([]) },
        job: { findMany: vi.fn().mockResolvedValue([]) },
        emailEvent: { createMany: vi.fn() },
    };
    const mockPrisma = {
        email: { findUnique: vi.fn() },
        emailEvent: { findFirst: vi.fn() },
        $transaction: (run: (client: typeof tx) => unknown) => run(tx),
    };
    return { mockPrisma, tx };
});

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/rateLimit", () => ({ checkRateLimit: async () => ({ allowed: true }) }));
vi.mock("../sequenceService", () => ({ SequenceService: { stopEnrollmentsForLead: vi.fn() } }));

import { recordEmailUnsubscribe } from "../trackingService";

describe("unsubscribe link in mail whose lead was deleted", () => {
    it("still suppresses the address the mail went to", async () => {
        const token = "123e4567-e89b-12d3-a456-426614174000";
        mockPrisma.email.findUnique.mockResolvedValue({
            id: "email-1", leadId: null, campaignId: "campaign-1", mailboxId: null, campaign: { teamId: "team-1" }, lead: null,
        });
        mockPrisma.emailEvent.findFirst.mockResolvedValue({ teamId: "team-1", leadId: null, payload: { recipient: "gone@example.com" } });

        await recordEmailUnsubscribe(token);

        expect(tx.suppressionEntry.upsert).toHaveBeenCalledWith(
            expect.objectContaining({ create: expect.objectContaining({ teamId: "team-1", email: "gone@example.com", reason: "UNSUBSCRIBE" }) }),
        );
    });
});
