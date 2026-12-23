import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetCurrentContext, mockCheckTeamPermission, mockPrisma, mockEnqueue, mockCheckCampaignStartApproval } = vi.hoisted(() => ({
    mockGetCurrentContext: vi.fn(),
    mockCheckTeamPermission: vi.fn(),
    mockPrisma: { campaign: { findFirst: vi.fn(), update: vi.fn() } },
    mockEnqueue: vi.fn(),
    mockCheckCampaignStartApproval: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ getCurrentContext: mockGetCurrentContext }));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/permissions", () => ({
    checkTeamPermission: mockCheckTeamPermission,
    TeamRole: { OWNER: "OWNER", ADMIN: "ADMIN", MEMBER: "MEMBER", VIEWER: "VIEWER" },
}));
vi.mock("@/lib/governance/campaignStartApproval", () => ({ checkCampaignStartApproval: mockCheckCampaignStartApproval }));
vi.mock("@/lib/queue", () => ({ JobQueue: { enqueue: mockEnqueue } }));
const { mockHasSendingChannel } = vi.hoisted(() => ({ mockHasSendingChannel: vi.fn() }));
vi.mock("@/lib/campaigns/sendingChannel", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/campaigns/sendingChannel")>()),
    hasSendingChannel: mockHasSendingChannel,
}));

import { POST } from "./route";

const run = (body: object = {}) =>
    POST(new Request("http://localhost/api/orchestrator/run", { method: "POST", body: JSON.stringify({ campaignId: "campaign-1", ...body }) }));

// The dashboard's Run and Schedule buttons reach this web route (the proxy keeps orchestrator/run on apps/web).
describe("POST /api/orchestrator/run (web)", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGetCurrentContext.mockResolvedValue({ userId: "user-1", teamId: "team-a" });
        mockCheckTeamPermission.mockResolvedValue(true);
        mockPrisma.campaign.findFirst.mockResolvedValue({ id: "campaign-1", teamId: "team-a" });
        mockCheckCampaignStartApproval.mockResolvedValue({ allowed: true });
        mockEnqueue.mockResolvedValue({ id: "job-1" });
        mockPrisma.campaign.update.mockResolvedValue({});
        mockHasSendingChannel.mockResolvedValue(true);
    });

    it("rejects a caller below MEMBER without touching the campaign", async () => {
        mockCheckTeamPermission.mockResolvedValue(false);

        const res = await run();

        expect(res.status).toBe(403);
        expect(mockCheckTeamPermission).toHaveBeenCalledWith("user-1", "team-a", "MEMBER");
        expect(mockPrisma.campaign.update).not.toHaveBeenCalled();
        expect(mockEnqueue).not.toHaveBeenCalled();
    });

    it("returns 202 and starts nothing while the campaign awaits approval", async () => {
        mockCheckCampaignStartApproval.mockResolvedValue({ allowed: false, status: 202, body: { status: "pending_approval", approvalId: "appr-1", message: "waiting" } });

        const res = await run();

        expect(res.status).toBe(202);
        expect(await res.json()).toMatchObject({ status: "pending_approval", approvalId: "appr-1" });
        expect(mockCheckCampaignStartApproval).toHaveBeenCalledWith({ teamId: "team-a", userId: "user-1", campaignId: "campaign-1" });
        expect(mockPrisma.campaign.update).not.toHaveBeenCalled();
        expect(mockEnqueue).not.toHaveBeenCalled();
    });

    it("rejects a signed-out caller, a missing campaignId and another team's campaign", async () => {
        mockGetCurrentContext.mockResolvedValueOnce({ userId: null, teamId: null });
        expect((await run()).status).toBe(401);

        const noId = await POST(new Request("http://localhost/api/orchestrator/run", { method: "POST", body: "{}" }));
        expect(noId.status).toBe(400);

        mockPrisma.campaign.findFirst.mockResolvedValueOnce(null);
        expect((await run()).status).toBe(404);

        expect(mockCheckCampaignStartApproval).not.toHaveBeenCalled();
        expect(mockPrisma.campaign.update).not.toHaveBeenCalled();
    });

    it("returns 500 and leaves the campaign as it was when the job cannot be queued", async () => {
        mockEnqueue.mockRejectedValueOnce(new Error("queue down"));
        expect((await run()).status).toBe(500);
        expect(mockPrisma.campaign.update).not.toHaveBeenCalled();
    });

    it("says it started when the job is queued, also when the status is not saved: the worker saves it again", async () => {
        mockPrisma.campaign.update.mockRejectedValueOnce(new Error("db down"));
        expect((await run()).status).toBe(200);
        expect(mockEnqueue).toHaveBeenCalledOnce();
    });

    it("starts nothing without a connected mailbox", async () => {
        mockHasSendingChannel.mockResolvedValue(false);
        const res = await run();
        expect(res.status).toBe(409);
        expect(await res.json()).toMatchObject({ code: "NO_SENDING_CHANNEL" });
        expect(mockEnqueue).not.toHaveBeenCalled();
    });

    it("waits for the chosen day when the campaign is scheduled", async () => {
        const startDate = "2027-01-05T09:00:00.000Z";
        const res = await run({ startDate });
        expect(await res.json()).toMatchObject({ status: "scheduled" });
        expect(mockEnqueue).toHaveBeenCalledExactlyOnceWith("campaign_execution", expect.anything(), { teamId: "team-a", priority: 1, processAt: new Date(startDate) });
        expect(mockPrisma.campaign.update).toHaveBeenCalledWith({ where: { id: "campaign-1" }, data: { status: "scheduled", scheduledStart: new Date(startDate) } });

        mockEnqueue.mockClear();
        expect((await run({ startDate: "soon" })).status).toBe(400);
        expect(mockEnqueue).not.toHaveBeenCalled();
    });

    it("starts the campaign when no approval is needed or it is approved", async () => {
        const res = await run();

        expect(res.status).toBe(200);
        expect(mockPrisma.campaign.update).toHaveBeenCalledWith({ where: { id: "campaign-1" }, data: { status: "active" } });
        expect(mockEnqueue).toHaveBeenCalledExactlyOnceWith("campaign_execution", { campaignId: "campaign-1", teamId: "team-a", userId: "user-1" }, { teamId: "team-a", priority: 1 });
    });
});
