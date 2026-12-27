import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetCurrentContext, mockPrisma, mockCheckTeamPermission, mockCheckCampaignStartApproval } = vi.hoisted(() => ({
    mockGetCurrentContext: vi.fn(),
    mockCheckCampaignStartApproval: vi.fn(),
    mockPrisma: {
        campaign: { findFirst: vi.fn() },
        campaignSequence: { findFirst: vi.fn(), update: vi.fn() },
        lead: { findMany: vi.fn() },
        agentMemory: { findFirst: vi.fn() },
        sequenceStep: { findMany: vi.fn() },
        $transaction: vi.fn(),
        sequenceEnrollment: { createMany: vi.fn() },
        connectedMailbox: { findMany: vi.fn() },
    },
    mockCheckTeamPermission: vi.fn(),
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

import { POST } from "./route";

function paramsFor(id: string) {
    return { params: Promise.resolve({ id }) };
}

describe("POST /api/campaigns/[id]/sequence/enroll - requires at least MEMBER (OPEN-217)", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGetCurrentContext.mockResolvedValue({ userId: "user-1", teamId: "team-1" });
        mockCheckTeamPermission.mockResolvedValue(true);
        mockCheckCampaignStartApproval.mockResolvedValue({ allowed: true });
        mockPrisma.campaign.findFirst.mockResolvedValue({ id: "campaign-1", teamId: "team-1" });
        mockPrisma.campaignSequence.findFirst.mockResolvedValue({
            id: "seq-1",
            status: "ACTIVE",
            steps: [{ stepOrder: 0, stepType: "email", delayDays: 0, delayHours: 0 }],
        });
        mockPrisma.sequenceStep.findMany.mockResolvedValue([]);
        mockPrisma.$transaction.mockImplementation((work: (tx: typeof mockPrisma) => unknown) => work(mockPrisma));
        mockPrisma.lead.findMany.mockResolvedValue([{ id: "lead-1" }]);
        mockPrisma.sequenceEnrollment.createMany.mockResolvedValue({ count: 1 });
        mockPrisma.connectedMailbox.findMany.mockResolvedValue([]);
    });

    it("rejects a caller below MEMBER role before enrolling any lead", async () => {
        mockCheckTeamPermission.mockResolvedValue(false);

        const res = await POST(new Request("http://localhost") as any, paramsFor("campaign-1"));

        expect(res.status).toBe(403);
        expect(mockPrisma.campaign.findFirst).not.toHaveBeenCalled();
        expect(mockPrisma.sequenceEnrollment.createMany).not.toHaveBeenCalled();
    });

    it("returns 202 and enrolls no lead while the campaign awaits approval", async () => {
        mockCheckCampaignStartApproval.mockResolvedValue({ allowed: false, status: 202, body: { status: "pending_approval", approvalId: "appr-1", message: "waiting" } });

        const res = await POST(new Request("http://localhost") as any, paramsFor("campaign-1"));

        expect(res.status).toBe(202);
        expect(mockCheckCampaignStartApproval).toHaveBeenCalledWith({ teamId: "team-1", userId: "user-1", campaignId: "campaign-1" });
        expect(mockPrisma.sequenceEnrollment.createMany).not.toHaveBeenCalled();
    });

    it("enrolls leads for a MEMBER-or-above caller", async () => {
        const res = await POST(new Request("http://localhost") as any, paramsFor("campaign-1"));

        expect(res.status).toBe(200);
        expect(mockPrisma.sequenceEnrollment.createMany).toHaveBeenCalled();
    });

    it("leaves mailboxId unset when the sequence has no configured senders", async () => {
        await POST(new Request("http://localhost") as any, paramsFor("campaign-1"));

        expect(mockPrisma.connectedMailbox.findMany).not.toHaveBeenCalled();
        const data = mockPrisma.sequenceEnrollment.createMany.mock.calls[0]![0].data;
        expect(data[0]).not.toHaveProperty("mailboxId");
    });

    it("distributes enrollments round-robin across the sequence's configured, still-connected senders (e.g. a selected Resend mailbox)", async () => {
        mockPrisma.campaignSequence.findFirst.mockResolvedValue({
            id: "seq-1",
            status: "ACTIVE",
            senderMailboxIds: ["resend-mailbox-1", "gmail-mailbox-1", "disconnected-mailbox-1"],
            steps: [{ stepOrder: 0, stepType: "email", delayDays: 0, delayHours: 0 }],
        });
        mockPrisma.lead.findMany.mockResolvedValue([{ id: "lead-1" }, { id: "lead-2" }, { id: "lead-3" }]);
        // disconnected-mailbox-1 is deliberately omitted, simulating a sender that was
        // disconnected after being selected in the builder - it must not be assigned.
        mockPrisma.connectedMailbox.findMany.mockResolvedValue([
            { id: "resend-mailbox-1" },
            { id: "gmail-mailbox-1" },
        ]);

        await POST(new Request("http://localhost") as any, paramsFor("campaign-1"));

        expect(mockPrisma.connectedMailbox.findMany).toHaveBeenCalledWith({
            where: { id: { in: ["resend-mailbox-1", "gmail-mailbox-1", "disconnected-mailbox-1"] }, teamId: "team-1", status: "CONNECTED" },
            select: { id: true },
        });
        const data = mockPrisma.sequenceEnrollment.createMany.mock.calls[0]![0].data;
        expect(data.map((d: any) => d.mailboxId)).toEqual(["resend-mailbox-1", "gmail-mailbox-1", "resend-mailbox-1"]);
    });
});

describe("POST /api/campaigns/[id]/sequence/enroll - errors", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGetCurrentContext.mockResolvedValue({ userId: "user-1", teamId: "team-1" });
        mockCheckTeamPermission.mockResolvedValue(true);
        mockCheckCampaignStartApproval.mockResolvedValue({ allowed: true });
    });

    it("returns 401 signed out, 404 for another team's campaign and 500 on a database error", async () => {
        mockGetCurrentContext.mockResolvedValueOnce({ userId: null, teamId: null });
        expect((await POST(new Request("http://localhost") as any, paramsFor("campaign-1"))).status).toBe(401);

        mockPrisma.campaign.findFirst.mockResolvedValueOnce(null);
        expect((await POST(new Request("http://localhost") as any, paramsFor("campaign-1"))).status).toBe(404);

        mockPrisma.campaign.findFirst.mockRejectedValueOnce(new Error("db down"));
        expect((await POST(new Request("http://localhost") as any, paramsFor("campaign-1"))).status).toBe(500);

        expect(mockCheckCampaignStartApproval).not.toHaveBeenCalled();
        expect(mockPrisma.sequenceEnrollment.createMany).not.toHaveBeenCalled();
    });
});
