import { describe, expect, it, vi, beforeEach } from "vitest";

vi.mock("@/lib/db", () => ({
    prisma: {
        lead: { update: vi.fn(), updateMany: vi.fn() },
        campaign: { findUnique: vi.fn(), update: vi.fn() },
        activity: { create: vi.fn() },
    },
}));

vi.mock("@/lib/sequenceService", () => ({
    SequenceService: { startSequence: vi.fn(), scheduleStep: vi.fn() },
}));

import { prisma } from "@/lib/db";
import { SequenceService } from "@/lib/sequenceService";
import { CampaignService } from "../campaignService";

const linkedInLead = { id: "lead-li", status: "NEW", linkedIn: "https://linkedin.com/in/a", email: null };
const emailLead = { id: "lead-mail", status: "NEW", linkedIn: null, email: "b@example.com" };

describe("CampaignService.startCampaign", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        (prisma.campaign.findUnique as any).mockResolvedValue({ id: "campaign-1", teamId: "team-1", variants: [], leadList: [linkedInLead, emailLead] });
        (prisma.lead.updateMany as any).mockResolvedValue({ count: 1 });
    });

    it("queues a lead only while it is still NEW, checked in the write itself", async () => {
        await CampaignService.startCampaign("campaign-1");

        for (const id of ["lead-li", "lead-mail"]) {
            expect(prisma.lead.updateMany).toHaveBeenCalledWith({ where: { id, status: "NEW" }, data: { status: "QUEUED" } });
        }
        expect(prisma.lead.update).not.toHaveBeenCalled();
        expect(SequenceService.startSequence).toHaveBeenCalledTimes(1);
        expect(SequenceService.scheduleStep).toHaveBeenCalledTimes(1);
    });

    // The list is read once, before the loop: an opt-out saved since then must keep its status and get no step.
    it("starts nothing for a lead whose status changed after the list was read", async () => {
        (prisma.lead.updateMany as any).mockResolvedValue({ count: 0 });

        await CampaignService.startCampaign("campaign-1");

        expect(prisma.lead.update).not.toHaveBeenCalled();
        expect(SequenceService.startSequence).not.toHaveBeenCalled();
        expect(SequenceService.scheduleStep).not.toHaveBeenCalled();
    });
});

// The legacy LinkedIn chain cannot send anything (the server runner only reads a page), so it stops at
// CONNECT and never reaches its EMAIL step. A lead we can email must not be put on it.
describe("CampaignService.startCampaign with a lead that has both an email and a LinkedIn URL", () => {
    it("emails the lead instead of starting the LinkedIn chain", async () => {
        vi.clearAllMocks();
        (prisma.campaign.findUnique as any).mockResolvedValue({
            id: "campaign-1", teamId: "team-1", variants: [],
            leadList: [{ id: "lead-both", status: "NEW", linkedIn: "https://linkedin.com/in/c", email: "c@example.com" }],
        });
        (prisma.lead.updateMany as any).mockResolvedValue({ count: 1 });

        await CampaignService.startCampaign("campaign-1");

        expect(SequenceService.scheduleStep).toHaveBeenCalledWith("lead-both", "", "EMAIL", 0, "team-1", undefined);
        expect(SequenceService.startSequence).not.toHaveBeenCalled();
    });
});
