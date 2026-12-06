import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma, mockRunAutomation } = vi.hoisted(() => ({
    mockPrisma: {
        activity: { create: vi.fn() },
        lead: { updateMany: vi.fn(), findFirst: vi.fn() },
    },
    mockRunAutomation: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/modules/linkedin-runner/service/linkedinRunnerService", () => ({
    linkedinRunnerService: { runAutomation: mockRunAutomation },
}));

import { handleLinkedInScrape } from "../linkedin-worker";

describe("handleLinkedInScrape", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockRunAutomation.mockResolvedValue({ result: "ok" });
        mockPrisma.activity.create.mockResolvedValue({});
        mockPrisma.lead.updateMany.mockResolvedValue({ count: 1 });
        mockPrisma.lead.findFirst.mockResolvedValue({ status: "NEW" });
    });

    const connect = { profileUrl: "https://linkedin.com/in/x", action: "connect", leadId: "lead-1", teamId: "team-1" };

    it("scopes the connection-sent write by teamId, not just leadId, and only over a lead still at NEW", async () => {
        await handleLinkedInScrape(connect);

        expect(mockPrisma.lead.updateMany).toHaveBeenCalledWith({
            where: { id: "lead-1", teamId: "team-1", status: { equals: "NEW", mode: "insensitive" } },
            data: { status: "connection_sent" },
        });
    });

    // The write is conditional on NEW in the database, so a lead that moved on after the read is left alone too.
    it("never writes over a status other than NEW", async () => {
        mockPrisma.lead.findFirst.mockResolvedValue({ status: "REPLIED" });
        mockPrisma.lead.updateMany.mockResolvedValue({ count: 0 });

        await handleLinkedInScrape(connect);

        expect(mockPrisma.lead.updateMany.mock.calls[0]![0].where.status).toEqual({ equals: "NEW", mode: "insensitive" });
    });

    // A job can wait in the queue after the person opts out, so the lead is checked again before anything is sent.
    it.each(["DNC", "do_not_contact", "OPT_OUT", "UNSUBSCRIBED"])(
        "sends nothing to a lead that became %s while the job was queued",
        async (status) => {
            mockPrisma.lead.findFirst.mockResolvedValue({ status });

            const result = await handleLinkedInScrape(connect);

            expect(mockRunAutomation).not.toHaveBeenCalled();
            expect(mockPrisma.lead.updateMany).not.toHaveBeenCalled();
            expect(result).toEqual({ skipped: true, reason: "do_not_contact" });
        }
    );

    it("reads the lead's status inside the job's own team", async () => {
        await handleLinkedInScrape(connect);

        expect(mockPrisma.lead.findFirst).toHaveBeenCalledWith({
            where: { id: "lead-1", teamId: "team-1" },
            select: { status: true },
        });
    });

    it("still scrapes a do-not-contact lead's profile, since a scrape contacts no one", async () => {
        mockPrisma.lead.findFirst.mockResolvedValue({ status: "DNC" });

        await handleLinkedInScrape({ ...connect, action: "scrape" });

        expect(mockRunAutomation).toHaveBeenCalled();
    });

    it("skips the lead write entirely when no teamId is present, instead of updating unscoped", async () => {
        await handleLinkedInScrape({
            profileUrl: "https://linkedin.com/in/x",
            action: "connect",
            leadId: "lead-1",
        });

        expect(mockPrisma.lead.updateMany).not.toHaveBeenCalled();
    });
});
