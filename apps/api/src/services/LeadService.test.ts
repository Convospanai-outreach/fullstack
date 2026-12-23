import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockDb, mockGetClient } = vi.hoisted(() => {
    const db = {
        lead: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
        campaign: { findFirst: vi.fn() },
    };
    return { mockDb: db, mockGetClient: vi.fn(() => db) };
});

vi.mock("@/lib/dbFactory", () => ({
    DbFactory: { getClient: mockGetClient },
}));
vi.mock("@/modules/audit/auditService", () => ({
    AuditService: { log: vi.fn() },
}));

import { LeadService } from "./LeadService";

describe("LeadService.upsert - campaignId ownership", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockDb.lead.findFirst.mockResolvedValue(null);
        mockDb.lead.create.mockResolvedValue({ id: "lead-1", email: "a@b.com" });
    });

    it("rejects a campaignId belonging to a different team", async () => {
        mockDb.campaign.findFirst.mockResolvedValue(null);

        await expect(
            LeadService.upsert("team-1", "user-1", { email: "a@b.com", campaignId: "campaign-victim" })
        ).rejects.toThrow("Invalid campaignId");
    });

    it("allows a campaignId that belongs to the caller's own team", async () => {
        mockDb.campaign.findFirst.mockResolvedValue({ id: "campaign-own" });

        await LeadService.upsert("team-1", "user-1", { email: "a@b.com", campaignId: "campaign-own" });

        expect(mockDb.campaign.findFirst).toHaveBeenCalledWith({
            where: { id: "campaign-own", teamId: "team-1" },
            select: { id: true },
        });
    });

    it("skips the campaign check when no campaignId is supplied", async () => {
        await LeadService.upsert("team-1", "user-1", { email: "a@b.com" });

        expect(mockDb.campaign.findFirst).not.toHaveBeenCalled();
    });
});

describe("LeadService.upsert - an existing lead keeps its do-not-contact status", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockDb.lead.update.mockResolvedValue({ id: "lead-old", email: "a@b.com" });
    });
    const written = () => mockDb.lead.update.mock.calls[0]![0].data;

    it.each(["DNC", "OPT_OUT", "STOPPED"])("keeps %s when the caller sends another status", async (status) => {
        mockDb.lead.findFirst.mockResolvedValue({ id: "lead-old", email: "a@b.com", status });

        await LeadService.upsert("team-1", "user-1", { email: "a@b.com", status: "NEW" });

        expect(written().status).toBe(status);
    });

    it("keeps saved tags when the caller sends an empty list", async () => {
        mockDb.lead.findFirst.mockResolvedValue({ id: "lead-old", email: "a@b.com", status: "NEW", tags: ["vip"] });

        await LeadService.upsert("team-1", "user-1", { email: "a@b.com", tags: [] });

        expect(written().tags).toEqual(["vip"]);
    });

    it("writes only while the status is still the one it read", async () => {
        mockDb.lead.findFirst.mockResolvedValue({ id: "lead-old", email: "a@b.com", status: "NEW" });

        await LeadService.upsert("team-1", "user-1", { email: "a@b.com", status: "CONTACTED" });

        expect(mockDb.lead.update.mock.calls[0]![0].where).toEqual({ id: "lead-old", status: "NEW" });
    });

    it.each([
        ["COLD", "HOT"],
        ["HOT", "CLOSED_WON"],
    ])("adding a %s lead again with the later stage %s moves it, only while the stage is still the one it read", async (saved, sent) => {
        mockDb.lead.findFirst.mockResolvedValue({ id: "lead-old", email: "a@b.com", status: "NEW", pipelineState: saved });

        await LeadService.upsert("team-1", "user-1", { email: "a@b.com", pipelineState: sent });

        expect(written()).toMatchObject({ pipelineState: sent, leadActivities: { create: { type: "STAGE_CHANGED", createdBy: "user-1", metadata: { from: saved, to: sent, cause: "PERSON" } } } });
        expect(mockDb.lead.update.mock.calls[0]![0].where).toEqual({ id: "lead-old", status: "NEW", pipelineState: saved });
    });

    it.each([
        ["HOT", "COLD"],
        ["MEETING_CONFIRMED", "WARM"],
        ["CLOSED_WON", "CLOSED_LOST"],
        ["CLOSED_LOST", "HOT"],
        ["HOT", undefined],
    ])("adding a %s lead again with stage %s does not write the stage, so a move made meanwhile stays", async (saved, sent) => {
        mockDb.lead.findFirst.mockResolvedValue({ id: "lead-old", email: "a@b.com", status: "NEW", pipelineState: saved });

        await LeadService.upsert("team-1", "user-1", { email: "a@b.com", pipelineState: sent });

        expect(written()).not.toHaveProperty("pipelineState");
        expect(written()).not.toHaveProperty("leadActivities");
    });

    it("keeps status and value that are not supplied", async () => {
        mockDb.lead.findFirst.mockResolvedValue({ id: "lead-old", email: "a@b.com", status: "REPLIED", pipelineState: "HOT", value: 5000 });

        await LeadService.upsert("team-1", "user-1", { email: "a@b.com" });

        expect(written()).toMatchObject({ status: "REPLIED", value: 5000 });
    });
});

describe("LeadService.upsert - the stage a new lead starts in", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockDb.lead.findFirst.mockResolvedValue(null);
        mockDb.lead.create.mockResolvedValue({ id: "lead-1", email: "a@b.com" });
    });
    const created = () => mockDb.lead.create.mock.calls[0]![0].data;

    it.each([undefined, "COLD"])("starts COLD without a log entry when the caller sends %s", async (pipelineState) => {
        await LeadService.upsert("team-1", "user-1", { email: "a@b.com", pipelineState });

        expect(created().pipelineState).toBe("COLD");
        expect(created()).not.toHaveProperty("leadActivities");
    });

    it("logs who added a lead as HOT", async () => {
        await LeadService.upsert("team-1", "user-1", { email: "a@b.com", pipelineState: "HOT" });

        expect(created()).toMatchObject({
            pipelineState: "HOT", hotAt: expect.any(Date),
            leadActivities: { create: { title: "Cold to Hot: set when the lead was added", createdBy: "user-1", metadata: { cause: "PERSON" } } },
        });
    });
});
