import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetCurrentContext, mockAuthorizePermission, mockPrisma, mockHandleEmailSending } = vi.hoisted(() => ({
    mockGetCurrentContext: vi.fn(),
    mockAuthorizePermission: vi.fn(),
    mockPrisma: {
        approvalRequest: { findUnique: vi.fn(), updateMany: vi.fn() },
        email: { update: vi.fn(), findFirst: vi.fn() },
        lead: { update: vi.fn(), findFirst: vi.fn() },
        campaign: { findFirst: vi.fn() },
        connectedMailbox: { findFirst: vi.fn() },
        teamMember: { count: vi.fn() },
    },
    mockHandleEmailSending: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ getCurrentContext: mockGetCurrentContext }));
vi.mock("@/lib/permissions", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/lib/permissions")>();
    return { ...actual, authorizePermission: mockAuthorizePermission };
});
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/workers/handlers/email-sending-worker", () => ({ handleEmailSending: mockHandleEmailSending }));

function postRequest(body: unknown) {
    return new Request("http://localhost/api/approvals/req-1", {
        method: "POST",
        body: JSON.stringify(body),
    }) as any;
}

function paramsFor(id: string) {
    return { params: Promise.resolve({ id }) };
}

describe("POST /api/approvals/[id] - requires RESOLVE_APPROVALS permission", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGetCurrentContext.mockResolvedValue({ userId: "user-1", teamId: "team-1" });
    });

    it("rejects a caller without RESOLVE_APPROVALS (e.g. a plain member or viewer)", async () => {
        const { APIError } = await import("@/lib/apiResponse");
        mockAuthorizePermission.mockRejectedValue(new APIError("Insufficient permissions: Requires resolve_approvals", 403));
        const { POST } = await import("./route");

        const response = await POST(postRequest({ action: "APPROVE" }), paramsFor("req-1"));

        expect(response.status).toBe(403);
        expect(mockPrisma.approvalRequest.findUnique).not.toHaveBeenCalled();
        expect(mockPrisma.approvalRequest.updateMany).not.toHaveBeenCalled();
    });

    it("rejects with no session before checking permission", async () => {
        mockGetCurrentContext.mockResolvedValue({ userId: null, teamId: null });
        const { POST } = await import("./route");

        const response = await POST(postRequest({ action: "APPROVE" }), paramsFor("req-1"));

        expect(response.status).toBe(401);
        expect(mockAuthorizePermission).not.toHaveBeenCalled();
    });

    it("allows an authorized reviewer to reject a request belonging to their team", async () => {
        mockAuthorizePermission.mockResolvedValue(undefined);
        mockPrisma.approvalRequest.findUnique.mockResolvedValue({ id: "req-1", teamId: "team-1", payload: {}, entityType: "lead" });
        mockPrisma.approvalRequest.updateMany.mockResolvedValue({ count: 1 });
        const { POST } = await import("./route");

        const response = await POST(postRequest({ action: "REJECT" }), paramsFor("req-1"));

        expect(response.status).toBe(200);
        expect(mockAuthorizePermission).toHaveBeenCalledWith("user-1", "team-1", "resolve_approvals");
    });

    it("still rejects a request belonging to a different team even with permission", async () => {
        mockAuthorizePermission.mockResolvedValue(undefined);
        mockPrisma.approvalRequest.findUnique.mockResolvedValue({ id: "req-1", teamId: "other-team" });
        const { POST } = await import("./route");

        const response = await POST(postRequest({ action: "APPROVE" }), paramsFor("req-1"));

        expect(response.status).toBe(404);
        expect(mockPrisma.approvalRequest.updateMany).not.toHaveBeenCalled();
    });

    it("OPEN-203: ignores a leadId/campaignId in the payload that belongs to another team instead of mutating or emailing through it", async () => {
        mockAuthorizePermission.mockResolvedValue(undefined);
        mockPrisma.approvalRequest.findUnique.mockResolvedValue({
            id: "req-1",
            teamId: "team-1",
            entityType: "MCP_TOOL_EXECUTION",
            actionType: "SEND_EMAIL",
            payload: { leadId: "victim-lead", campaignId: "victim-campaign", emailId: "victim-email" },
        });
        mockPrisma.approvalRequest.updateMany.mockResolvedValue({ count: 1 });
        // Every ownership lookup fails: none of these entities belong to team-1
        mockPrisma.campaign.findFirst.mockResolvedValue(null);
        mockPrisma.lead.findFirst.mockResolvedValue(null);
        mockPrisma.email.findFirst.mockResolvedValue(null);
        const { POST } = await import("./route");

        const response = await POST(postRequest({ action: "APPROVE" }), paramsFor("req-1"));

        expect(response.status).toBe(200);
        expect(mockPrisma.campaign.findFirst).toHaveBeenCalledWith({ where: { id: "victim-campaign", teamId: "team-1" }, select: { id: true } });
        expect(mockPrisma.lead.findFirst).toHaveBeenCalledWith({ where: { id: "victim-lead", teamId: "team-1" }, select: { id: true } });
        expect(mockPrisma.email.update).not.toHaveBeenCalled();
        expect(mockPrisma.lead.update).not.toHaveBeenCalled();
        expect(mockHandleEmailSending).not.toHaveBeenCalled();
    });

    it("proceeds with the email/lead side effects when the payload's ids do belong to the caller's own team", async () => {
        mockAuthorizePermission.mockResolvedValue(undefined);
        mockPrisma.approvalRequest.findUnique.mockResolvedValue({
            id: "req-1",
            teamId: "team-1",
            entityType: "lead",
            actionType: "SEND_EMAIL",
            payload: { leadId: "lead-1", campaignId: "campaign-1" },
        });
        mockPrisma.approvalRequest.updateMany.mockResolvedValue({ count: 1 });
        mockPrisma.campaign.findFirst.mockResolvedValue({ id: "campaign-1" });
        mockPrisma.lead.findFirst.mockResolvedValue({ id: "lead-1" });
        mockPrisma.lead.update.mockResolvedValue({ id: "lead-1" });
        mockHandleEmailSending.mockResolvedValue({ status: "sent" });
        const { POST } = await import("./route");

        const response = await POST(postRequest({ action: "APPROVE" }), paramsFor("req-1"));

        expect(response.status).toBe(200);
        // The sender sets the lead's status once the email really goes out; the route must not claim it first.
        expect(mockPrisma.lead.update).not.toHaveBeenCalled();
        expect(mockHandleEmailSending).toHaveBeenCalledWith(expect.objectContaining({ leadId: "lead-1", campaignId: "campaign-1", teamId: "team-1" }));
    });

    it("leaves the lead alone when the send fails, so it is not shown as SENT", async () => {
        mockAuthorizePermission.mockResolvedValue(undefined);
        mockPrisma.approvalRequest.findUnique.mockResolvedValue({
            id: "req-1",
            teamId: "team-1",
            entityType: "lead",
            actionType: "SEND_EMAIL",
            payload: { leadId: "lead-1", campaignId: "campaign-1" },
        });
        mockPrisma.approvalRequest.updateMany.mockResolvedValue({ count: 1 });
        mockPrisma.campaign.findFirst.mockResolvedValue({ id: "campaign-1" });
        mockPrisma.lead.findFirst.mockResolvedValue({ id: "lead-1" });
        mockHandleEmailSending.mockRejectedValue(new Error("Mailbox daily sending limit reached"));
        const { POST } = await import("./route");

        const response = await POST(postRequest({ action: "APPROVE" }), paramsFor("req-1"));

        expect(response.status).toBe(200);
        expect(mockPrisma.lead.update).not.toHaveBeenCalled();
    });

    it("OPEN-203: ignores a mailboxId in the payload that belongs to another team instead of sending through it", async () => {
        mockAuthorizePermission.mockResolvedValue(undefined);
        mockPrisma.approvalRequest.findUnique.mockResolvedValue({
            id: "req-1",
            teamId: "team-1",
            entityType: "lead",
            actionType: "SEND_EMAIL",
            payload: { leadId: "lead-1", campaignId: "campaign-1", mailboxId: "victim-mailbox" },
        });
        mockPrisma.approvalRequest.updateMany.mockResolvedValue({ count: 1 });
        mockPrisma.campaign.findFirst.mockResolvedValue({ id: "campaign-1" });
        mockPrisma.lead.findFirst.mockResolvedValue({ id: "lead-1" });
        mockPrisma.lead.update.mockResolvedValue({ id: "lead-1" });
        mockPrisma.connectedMailbox.findFirst.mockResolvedValue(null);
        mockHandleEmailSending.mockResolvedValue({ status: "sent" });
        const { POST } = await import("./route");

        const response = await POST(postRequest({ action: "APPROVE" }), paramsFor("req-1"));

        expect(response.status).toBe(200);
        expect(mockPrisma.connectedMailbox.findFirst).toHaveBeenCalledWith({ where: { id: "victim-mailbox", teamId: "team-1" }, select: { id: true } });
        expect(mockHandleEmailSending).toHaveBeenCalledWith(expect.objectContaining({ mailboxId: null }));
    });
});

describe("POST /api/approvals/[id] - a request is decided only once", () => {
    let status: string;
    beforeEach(() => {
        vi.clearAllMocks();
        status = "PENDING";
        mockGetCurrentContext.mockResolvedValue({ userId: "user-1", teamId: "team-1" });
        mockAuthorizePermission.mockResolvedValue(undefined);
        mockPrisma.campaign.findFirst.mockResolvedValue({ id: "campaign-1" });
        mockPrisma.lead.findFirst.mockResolvedValue({ id: "lead-1" });
        mockHandleEmailSending.mockResolvedValue({ status: "sent" });
        mockPrisma.approvalRequest.findUnique.mockImplementation(async () => ({
            id: "req-1", teamId: "team-1", status, entityType: "Lead", entityId: "lead-1", actionType: "SEND_EMAIL_DRAFT", payload: { leadId: "lead-1", campaignId: "campaign-1" },
        }));
        mockPrisma.approvalRequest.updateMany.mockImplementation(async ({ where, data }: any) => {
            if (where.id !== "req-1" || where.teamId !== "team-1" || (where.status && where.status !== status)) return { count: 0 };
            status = data.status;
            return { count: 1 };
        });
    });

    it("sends one email when it is approved twice, also when both requests read it as pending", async () => {
        const { POST } = await import("./route");
        const approve = () => POST(postRequest({ action: "APPROVE" }), paramsFor("req-1"));
        const pending = await mockPrisma.approvalRequest.findUnique();

        const first = await approve();
        expect(first.status).toBe(200);
        expect((await first.json()).approval).toMatchObject({ id: "req-1", status: "APPROVED" });

        expect((await approve()).status).toBe(409);
        mockPrisma.approvalRequest.findUnique.mockResolvedValueOnce(pending);
        expect((await approve()).status).toBe(409);
        expect(mockHandleEmailSending).toHaveBeenCalledTimes(1);
    });

    it("does not send a rejected request, and does not reject a sent one", async () => {
        const { POST } = await import("./route");

        status = "REJECTED";
        expect((await POST(postRequest({ action: "APPROVE" }), paramsFor("req-1"))).status).toBe(409);
        expect(mockHandleEmailSending).not.toHaveBeenCalled();

        status = "APPROVED";
        expect((await POST(postRequest({ action: "REJECT" }), paramsFor("req-1"))).status).toBe(409);
        expect(status).toBe("APPROVED");
    });
});

const { mockDecideContentPost } = vi.hoisted(() => ({ mockDecideContentPost: vi.fn() }));
vi.mock("@/modules/creator-funnel/contentPostDecision", () => ({ decideContentPost: mockDecideContentPost }));

describe("POST /api/approvals/[id] - content posts", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGetCurrentContext.mockResolvedValue({ userId: "user-1", teamId: "team-1" });
        mockAuthorizePermission.mockResolvedValue(undefined);
        mockPrisma.approvalRequest.findUnique.mockResolvedValue({
            id: "req-1", teamId: "team-1", actionType: "CONTENT_POST_PUBLISH", entityType: "ContentPost", entityId: "post-1", payload: {},
        });
        mockDecideContentPost.mockResolvedValue(true);
    });

    it("decides through the guarded post decision and never touches the email path", async () => {
        const { POST } = await import("./route");

        const approved = await POST(postRequest({ action: "APPROVE" }), paramsFor("req-1"));
        expect(approved.status).toBe(200);
        expect(mockDecideContentPost).toHaveBeenCalledWith("team-1", "req-1", "user-1", "APPROVED", undefined);

        await POST(postRequest({ action: "REJECT", reason: "Wrong link" }), paramsFor("req-1"));
        expect(mockDecideContentPost).toHaveBeenLastCalledWith("team-1", "req-1", "user-1", "REJECTED", "Wrong link");

        expect(mockPrisma.approvalRequest.updateMany).not.toHaveBeenCalled();
        expect(mockPrisma.email.update).not.toHaveBeenCalled();
        expect(mockHandleEmailSending).not.toHaveBeenCalled();
    });

    it("409s when the request was already decided or withdrawn by an edit", async () => {
        mockDecideContentPost.mockResolvedValue(false);
        const { POST } = await import("./route");
        expect((await POST(postRequest({ action: "APPROVE" }), paramsFor("req-1"))).status).toBe(409);
    });

    it("needs an explicit action", async () => {
        const { POST } = await import("./route");
        expect((await POST(postRequest({}), paramsFor("req-1"))).status).toBe(400);
        expect(mockDecideContentPost).not.toHaveBeenCalled();
    });
});

describe("POST /api/approvals/[id] - campaign start self-approval", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGetCurrentContext.mockResolvedValue({ userId: "user-1", teamId: "team-1" });
        mockAuthorizePermission.mockResolvedValue(undefined);
        mockPrisma.approvalRequest.findUnique.mockResolvedValue({
            id: "req-1", teamId: "team-1", actionType: "CAMPAIGN_START", entityType: "Campaign", entityId: "campaign-1",
            requesterId: "user-1", payload: { campaignId: "campaign-1" },
        });
        mockPrisma.approvalRequest.updateMany.mockResolvedValue({ count: 1 });
    });

    it("refuses to let the requester approve while another admin could", async () => {
        mockPrisma.teamMember.count.mockResolvedValue(1);
        const { POST } = await import("./route");

        const response = await POST(postRequest({ action: "APPROVE" }), paramsFor("req-1"));

        expect(response.status).toBe(403);
        expect(mockPrisma.approvalRequest.updateMany).not.toHaveBeenCalled();
    });

    it("lets a sole approver approve their own request, and anyone reject it", async () => {
        mockPrisma.teamMember.count.mockResolvedValue(0);
        const { POST } = await import("./route");
        expect((await POST(postRequest({ action: "APPROVE" }), paramsFor("req-1"))).status).toBe(200);

        mockPrisma.teamMember.count.mockResolvedValue(1);
        expect((await POST(postRequest({ action: "REJECT" }), paramsFor("req-1"))).status).toBe(200);
        expect(mockPrisma.approvalRequest.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "REJECTED" }) }));
    });
});

describe("POST /api/approvals/[id] - held AI messages (MESSAGE_SEND)", () => {
    const held = {
        id: "req-1",
        teamId: "team-1",
        actionType: "MESSAGE_SEND",
        status: "PENDING",
        payload: { jobType: "SEQUENCE_ACTION", jobPayload: { enrollmentId: "e1" }, channel: "EMAIL", body: "Hi" },
    };

    beforeEach(() => {
        vi.clearAllMocks();
        vi.resetModules();
        mockGetCurrentContext.mockResolvedValue({ userId: "user-1", teamId: "team-1" });
        mockAuthorizePermission.mockResolvedValue(undefined);
        mockPrisma.approvalRequest.findUnique.mockResolvedValue(held);
    });

    it("approving queues the send job instead of updating the row directly", async () => {
        const approve = vi.fn().mockResolvedValue(undefined);
        vi.doMock("@/modules/governance/messageApproval", () => ({ approveMessageSend: approve, rejectMessageSend: vi.fn(), resolveNeedsAttention: vi.fn() }));
        const { POST } = await import("./route");

        const response = await POST(postRequest({ action: "APPROVE", body: "Edited" }), paramsFor("req-1"));

        expect(response.status).toBe(200);
        expect(approve).toHaveBeenCalledWith(held, "team-1", "user-1", { body: "Edited" });
        expect(mockPrisma.approvalRequest.updateMany).not.toHaveBeenCalled();
        expect(mockHandleEmailSending).not.toHaveBeenCalled();
    });

    it("answers 409 when the approval has expired or was already decided", async () => {
        vi.doMock("@/modules/governance/messageApproval", () => ({
            approveMessageSend: vi.fn().mockRejectedValue(new Error("This message approval has expired or was already decided.")),
            rejectMessageSend: vi.fn(),
            resolveNeedsAttention: vi.fn(),
        }));
        const { POST } = await import("./route");

        const response = await POST(postRequest({ action: "APPROVE" }), paramsFor("req-1"));

        expect(response.status).toBe(409);
    });

    it("retry, write and skip go to the needs-attention resolver with the reviewer text", async () => {
        const resolve = vi.fn().mockResolvedValue(undefined);
        vi.doMock("@/modules/governance/messageApproval", () => ({ approveMessageSend: vi.fn(), rejectMessageSend: vi.fn(), resolveNeedsAttention: resolve }));
        const { POST } = await import("./route");

        const response = await POST(postRequest({ action: "WRITE", subject: "Hi", body: "Mine" }), paramsFor("req-1"));

        expect(response.status).toBe(200);
        expect(resolve).toHaveBeenCalledWith(held, "team-1", "user-1", "WRITE", { subject: "Hi", body: "Mine" });
    });

    it("answers 409 with the reason when the resolver refuses", async () => {
        vi.doMock("@/modules/governance/messageApproval", () => ({
            approveMessageSend: vi.fn(),
            rejectMessageSend: vi.fn(),
            resolveNeedsAttention: vi.fn().mockRejectedValue(new Error("This message was already handled.")),
        }));
        const { POST } = await import("./route");

        const response = await POST(postRequest({ action: "RETRY" }), paramsFor("req-1"));

        expect(response.status).toBe(409);
        expect((await response.json()).error).toBe("This message was already handled.");
    });
});
