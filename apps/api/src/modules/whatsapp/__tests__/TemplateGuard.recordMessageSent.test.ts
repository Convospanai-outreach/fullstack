import { beforeEach, describe, expect, it, vi } from "vitest";

const { prisma } = vi.hoisted(() => ({
    prisma: { lead: { findUnique: vi.fn() }, whatsAppMessage: { create: vi.fn() } },
}));
vi.mock("@/lib/db", () => ({ prisma }));

import { TemplateGuard } from "../TemplateGuard";

describe("TemplateGuard.recordMessageSent", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        prisma.lead.findUnique.mockResolvedValue({ teamId: "team-1" });
        prisma.whatsAppMessage.create.mockResolvedValue({ id: "msg-1" });
    });

    it("stores Meta's message id on the outbound row", async () => {
        await TemplateGuard.recordMessageSent("lead-1", "Hi", false, "wamid.OUT");

        expect(prisma.whatsAppMessage.create).toHaveBeenCalledWith({
            data: { leadId: "lead-1", teamId: "team-1", body: "Hi", direction: "OUTBOUND", status: "sent", providerMessageId: "wamid.OUT" },
        });
    });

    it("stores null when there is no message id", async () => {
        await TemplateGuard.recordMessageSent("lead-1", "Hi", false);

        expect(prisma.whatsAppMessage.create).toHaveBeenCalledWith({ data: expect.objectContaining({ providerMessageId: null }) });
    });
});
