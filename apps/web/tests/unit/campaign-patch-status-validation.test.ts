import { beforeEach, describe, expect, it, vi } from "vitest";

// roadmap 3.3 (S-10): PATCH /api/campaigns/[id] wrote any `status` string
// straight into Campaign.status. It must now be one of the real statuses.

const { mockCampaign, mockCheckCampaignStartApproval } = vi.hoisted(() => ({
    mockCampaign: { findFirst: vi.fn(), findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    mockCheckCampaignStartApproval: vi.fn(),
}));

vi.mock("@/lib/campaigns/sendingChannel", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/campaigns/sendingChannel")>()),
    hasSendingChannel: vi.fn().mockResolvedValue(true),
}));
vi.mock("@/lib/auth", () => ({
    getCurrentContext: vi.fn(async () => ({ userId: "user-1", teamId: "team-1" })),
}));
vi.mock("@/lib/permissions", () => ({
    TeamRole: { OWNER: "owner", ADMIN: "admin", MEMBER: "member", VIEWER: "viewer" },
    authorizeRole: vi.fn(async () => undefined),
}));
vi.mock("@/lib/db", () => ({ prisma: { campaign: mockCampaign }, DbNull: Symbol("DbNull") }));
vi.mock("@/lib/campaignService", () => ({
    CampaignService: { startCampaign: vi.fn(), pauseCampaign: vi.fn(), addLeadsToCampaign: vi.fn() },
}));
vi.mock("@/lib/governance/campaignStartApproval", () => ({ checkCampaignStartApproval: mockCheckCampaignStartApproval }));

import { PATCH } from "@/app/api/campaigns/[id]/route";

function patch(body: unknown) {
    return PATCH(
        new Request("http://localhost/api/campaigns/camp-1", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
        }),
        { params: Promise.resolve({ id: "camp-1" }) }
    );
}

describe("PATCH /api/campaigns/[id] status validation", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockCampaign.findFirst.mockResolvedValue({ id: "camp-1", teamId: "team-1", leadList: [] });
        mockCampaign.findUnique.mockResolvedValue({ id: "camp-1", leadList: [] });
        mockCampaign.update.mockResolvedValue({});
        mockCheckCampaignStartApproval.mockResolvedValue({ allowed: true });
    });

    it("rejects an arbitrary status string without writing it", async () => {
        const res = await patch({ status: "<script>pwned</script>" });
        expect(res.status).toBe(400);
        expect(mockCampaign.update).not.toHaveBeenCalled();
    });

    it("still writes a real status", async () => {
        const res = await patch({ status: "completed", name: "Q4 push" });
        expect(res.status).toBe(200);
        expect(mockCampaign.update).toHaveBeenCalledWith({
            where: { id: "camp-1" },
            data: { status: "completed", name: "Q4 push" },
        });
    });

    it("holds a status change to active while the campaign awaits approval", async () => {
        mockCheckCampaignStartApproval.mockResolvedValue({
            allowed: false,
            status: 202,
            body: { status: "pending_approval", approvalId: "appr-1", message: "waiting" },
        });

        const res = await patch({ status: "active" });

        expect(res.status).toBe(202);
        expect(mockCampaign.update).not.toHaveBeenCalled();
    });
});

describe("PATCH /api/campaigns/[id] draft status", () => {
    it("does not put a started campaign back into draft", async () => {
        mockCampaign.update.mockClear();
        mockCampaign.findFirst.mockResolvedValue({ id: "camp-1", teamId: "team-1", status: "draft", leadList: [] });
        // Another request starts the campaign between that read and the write.
        mockCampaign.updateMany.mockResolvedValue({ count: 0 });

        const req = new Request("http://localhost/api/campaigns/camp-1", { method: "PATCH", body: JSON.stringify({ status: "draft" }) });
        const res = await PATCH(req, { params: Promise.resolve({ id: "camp-1" }) });

        expect(res.status).toBe(409);
        expect(mockCampaign.updateMany).toHaveBeenCalledWith({ where: { id: "camp-1", status: "draft" }, data: { status: "draft" } });
        expect(mockCampaign.update).not.toHaveBeenCalled();
    });
});
