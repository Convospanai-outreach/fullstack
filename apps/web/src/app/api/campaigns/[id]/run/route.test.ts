import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetCurrentContext, mockPrisma, mockCheckTeamPermission, mockEnqueue, mockCheckCampaignStartApproval } = vi.hoisted(() => ({
    mockGetCurrentContext: vi.fn(),
    mockPrisma: {
        campaign: { findFirst: vi.fn(), update: vi.fn() },
    },
    mockCheckTeamPermission: vi.fn(),
    mockEnqueue: vi.fn(),
    mockCheckCampaignStartApproval: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ getCurrentContext: mockGetCurrentContext }));
vi.mock("@/lib/campaigns/sendingChannel", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/campaigns/sendingChannel")>()),
    hasSendingChannel: vi.fn().mockResolvedValue(true),
}));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/permissions", () => ({
    checkTeamPermission: mockCheckTeamPermission,
    TeamRole: { OWNER: "OWNER", ADMIN: "ADMIN", MEMBER: "MEMBER", VIEWER: "VIEWER" },
}));
vi.mock("@/lib/governance/campaignStartApproval", () => ({ checkCampaignStartApproval: mockCheckCampaignStartApproval }));
vi.mock("@/lib/queue", () => ({ JobQueue: { enqueue: mockEnqueue } }));

import { POST } from "./route";

function paramsFor(id: string) {
    return { params: Promise.resolve({ id }) };
}

describe("POST /api/campaigns/[id]/run - requires at least MEMBER (OPEN-218)", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGetCurrentContext.mockResolvedValue({ userId: "user-1", teamId: "team-1" });
        mockCheckTeamPermission.mockResolvedValue(true);
        mockPrisma.campaign.findFirst.mockResolvedValue({ id: "campaign-1", teamId: "team-1" });
        mockPrisma.campaign.update.mockResolvedValue({ id: "campaign-1", status: "active" });
        mockEnqueue.mockResolvedValue({ id: "job-1" });
        mockCheckCampaignStartApproval.mockResolvedValue({ allowed: true });
    });

    it("rejects a caller below MEMBER role before activating the campaign", async () => {
        mockCheckTeamPermission.mockResolvedValue(false);

        const res = await POST(new Request("http://localhost") as any, paramsFor("campaign-1"));

        expect(res.status).toBe(403);
        expect(mockPrisma.campaign.update).not.toHaveBeenCalled();
        expect(mockEnqueue).not.toHaveBeenCalled();
    });

    it("activates the campaign for a MEMBER-or-above caller", async () => {
        const res = await POST(new Request("http://localhost") as any, paramsFor("campaign-1"));

        expect(res.status).toBe(200);
        expect(mockPrisma.campaign.update).toHaveBeenCalledWith({
            where: { id: "campaign-1" },
            data: { status: "active" },
        });
        expect(mockEnqueue).toHaveBeenCalledExactlyOnceWith("campaign_execution", { campaignId: "campaign-1", teamId: "team-1", userId: "user-1" }, { teamId: "team-1", priority: 1 });
    });

    it("says it started when the job is queued, also when the status is not saved: the worker saves it again", async () => {
        mockPrisma.campaign.update.mockRejectedValueOnce(new Error("db down"));
        expect((await POST(new Request("http://localhost") as any, paramsFor("campaign-1"))).status).toBe(200);
        expect(mockEnqueue).toHaveBeenCalledOnce();
    });

    it("files an approval request instead of activating when the team policy requires one", async () => {
        mockCheckCampaignStartApproval.mockResolvedValue({
            allowed: false,
            status: 202,
            body: { status: "pending_approval", approvalId: "approval-1", message: "pending" },
        });

        const res = await POST(new Request("http://localhost") as any, paramsFor("campaign-1"));

        expect(res.status).toBe(202);
        expect(await res.json()).toMatchObject({ status: "pending_approval", approvalId: "approval-1" });
        expect(mockCheckCampaignStartApproval).toHaveBeenCalledWith({ teamId: "team-1", userId: "user-1", campaignId: "campaign-1" });
        expect(mockPrisma.campaign.update).not.toHaveBeenCalled();
        expect(mockEnqueue).not.toHaveBeenCalled();
    });
});
