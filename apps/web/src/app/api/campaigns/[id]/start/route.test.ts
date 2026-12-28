import { beforeEach, describe, expect, it, vi } from "vitest";

const {
    mockGetCurrentContext,
    mockCheckTeamPermission,
    mockPrisma,
    mockEnrollCampaignLeads,
    mockEnqueue,
    mockCheckCredits,
    mockCheckCampaignStartApproval,
    mockSummarizeGate,
} = vi.hoisted(() => ({
    mockSummarizeGate: vi.fn(),
    mockGetCurrentContext: vi.fn(),
    mockCheckTeamPermission: vi.fn(),
    mockPrisma: {
        campaign: { findFirst: vi.fn(), update: vi.fn() },
        lead: { count: vi.fn() },
        organizationPolicy: { findUnique: vi.fn() },
    },
    mockEnrollCampaignLeads: vi.fn(),
    mockEnqueue: vi.fn(),
    mockCheckCredits: vi.fn(),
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
vi.mock("@/lib/campaigns/enrollment", () => ({ enrollCampaignLeads: mockEnrollCampaignLeads }));
vi.mock("@/modules/governance/campaignSendGate", () => ({ summarizeCampaignSendGate: mockSummarizeGate }));
vi.mock("@/lib/governance/campaignStartApproval", () => ({ checkCampaignStartApproval: mockCheckCampaignStartApproval }));
vi.mock("@/lib/queue", () => ({ JobQueue: { enqueue: mockEnqueue } }));
vi.mock("@/lib/credits", () => ({ checkCredits: mockCheckCredits }));

import { POST } from "./route";

function paramsFor(id: string) {
    return { params: Promise.resolve({ id }) };
}
function call(id = "campaign-1") {
    return POST(new Request("http://localhost") as any, paramsFor(id));
}

describe("POST /api/campaigns/[id]/start - unified guarded start (roadmap 2.12 / B-12)", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGetCurrentContext.mockResolvedValue({ userId: "user-1", teamId: "team-1" });
        mockCheckTeamPermission.mockResolvedValue(true);
        mockPrisma.campaign.findFirst.mockResolvedValue({ id: "campaign-1", teamId: "team-1" });
        mockPrisma.campaign.update.mockResolvedValue({});
        mockPrisma.lead.count.mockResolvedValue(3);
        mockPrisma.organizationPolicy.findUnique.mockResolvedValue(null);
        mockCheckCampaignStartApproval.mockResolvedValue({ allowed: true });
        mockSummarizeGate.mockResolvedValue({ gateOn: false });
        mockCheckCredits.mockResolvedValue(true);
    });

    it("refuses to start when the DPDP gate would block every lead, and says why", async () => {
        mockSummarizeGate.mockResolvedValue({ gateOn: true, total: 3, blocked: 3, reason: "No consent or proven public source" });
        const res = await call();
        const body = await res.json();
        expect(res.status).toBe(409);
        expect(body).toMatchObject({ code: "NO_LAWFUL_BASIS", blocked: 3, total: 3 });
        expect(body.error).toContain("No consent or proven public source");
        expect(mockEnrollCampaignLeads).not.toHaveBeenCalled();
        expect(mockEnqueue).not.toHaveBeenCalled();
        expect(mockPrisma.campaign.update).not.toHaveBeenCalled();
    });

    it("starts, and reports how many leads the DPDP gate will skip, when only some are blocked", async () => {
        mockSummarizeGate.mockResolvedValue({ gateOn: true, total: 3, blocked: 1, reason: "No consent or proven public source" });
        mockEnrollCampaignLeads.mockResolvedValue({ ok: true, candidates: 3, enrolled: 3, alreadyEnrolled: 0 });
        const res = await call();
        const body = await res.json();
        expect(res.status).toBe(200);
        expect(body).toMatchObject({ success: true, blocked: 1, blockedReason: "No consent or proven public source" });
    });

    it("adds nothing to the response when the gate is off or blocks nobody", async () => {
        mockEnrollCampaignLeads.mockResolvedValue({ ok: true, candidates: 3, enrolled: 3, alreadyEnrolled: 0 });
        mockSummarizeGate.mockResolvedValue({ gateOn: true, total: 3, blocked: 0, reason: "No consent or proven public source" });
        const body = await (await call()).json();
        expect(body).not.toHaveProperty("blocked");
    });

    it("401s an unauthenticated caller", async () => {
        mockGetCurrentContext.mockResolvedValue({ userId: null, teamId: null });
        const res = await call();
        expect(res.status).toBe(401);
        expect(mockEnrollCampaignLeads).not.toHaveBeenCalled();
        expect(mockEnqueue).not.toHaveBeenCalled();
    });

    it("403s a caller below MEMBER before doing anything", async () => {
        mockCheckTeamPermission.mockResolvedValue(false);
        const res = await call();
        expect(res.status).toBe(403);
        expect(mockPrisma.campaign.findFirst).not.toHaveBeenCalled();
        expect(mockEnrollCampaignLeads).not.toHaveBeenCalled();
    });

    it("404s when the campaign is not in the caller's team", async () => {
        mockPrisma.campaign.findFirst.mockResolvedValue(null);
        const res = await call();
        expect(res.status).toBe(404);
        expect(mockEnrollCampaignLeads).not.toHaveBeenCalled();
        expect(mockEnqueue).not.toHaveBeenCalled();
    });

    it("files an approval request instead of starting when the team policy requires one", async () => {
        mockCheckCampaignStartApproval.mockResolvedValue({
            allowed: false,
            status: 202,
            body: { status: "pending_approval", approvalId: "approval-1", message: "pending" },
        });
        const res = await call();
        expect(res.status).toBe(202);
        expect(await res.json()).toMatchObject({ status: "pending_approval", approvalId: "approval-1" });
        expect(mockCheckCampaignStartApproval).toHaveBeenCalledWith({ teamId: "team-1", userId: "user-1", campaignId: "campaign-1" });
        expect(mockEnrollCampaignLeads).not.toHaveBeenCalled();
        expect(mockEnqueue).not.toHaveBeenCalled();
        expect(mockPrisma.campaign.update).not.toHaveBeenCalled();
    });

    it("takes the sequence path and marks the campaign active when a runnable sequence exists", async () => {
        mockEnrollCampaignLeads.mockResolvedValue({ ok: true, candidates: 3, enrolled: 2, alreadyEnrolled: 1 });
        const res = await call();
        const body = await res.json();
        expect(res.status).toBe(200);
        expect(body).toMatchObject({ success: true, mode: "sequence", enrolled: 2, alreadyEnrolled: 1 });
        expect(mockPrisma.campaign.update).toHaveBeenCalledWith({ where: { id: "campaign-1" }, data: { status: "active" } });
        expect(mockEnqueue).not.toHaveBeenCalled();
    });

    it("without a sequence, hands the campaign to the API worker, which has the lead check, the critic and the message check", async () => {
        mockEnrollCampaignLeads.mockResolvedValue({ ok: false, code: "NO_SEQUENCE", error: "no sequence" });
        const res = await call();
        const body = await res.json();
        expect(res.status).toBe(200);
        expect(body).toMatchObject({ success: true, mode: "launch", leads: 3 });
        expect(mockEnqueue).toHaveBeenCalledExactlyOnceWith("campaign_execution", { campaignId: "campaign-1", teamId: "team-1", userId: "user-1" }, { teamId: "team-1", priority: 1 });
        // Active now, so the Start button is gone before the worker gets to it.
        expect(mockPrisma.campaign.update).toHaveBeenCalledWith({ where: { id: "campaign-1" }, data: { status: "active" } });
    });

    it("says it started when the job is queued, also when the status is not saved: the worker saves it again", async () => {
        mockEnrollCampaignLeads.mockResolvedValue({ ok: false, code: "NO_SEQUENCE", error: "no sequence" });
        mockPrisma.campaign.update.mockRejectedValueOnce(new Error("db down"));
        const res = await call();
        expect(res.status).toBe(200);
        expect(await res.json()).toMatchObject({ success: true, mode: "launch" });
        expect(mockEnqueue).toHaveBeenCalledOnce();
    });

    // Looking the lead up is 1 credit, writing its email up to 3, and the AI editor up to 3 more when the team has it on.
    it.each([[false, 12, "up to 4 per lead"], [true, 21, "up to 7 per lead"]])("without a sequence, starts nothing when the team cannot pay for the whole work (message checks on: %s)", async (checksMessages, credits, perLead) => {
        mockEnrollCampaignLeads.mockResolvedValue({ ok: false, code: "NO_SEQUENCE", error: "no sequence" });
        mockPrisma.organizationPolicy.findUnique.mockResolvedValue({ checksMessages });
        mockCheckCredits.mockResolvedValue(false);
        const res = await call();
        expect(res.status).toBe(402);
        const body = await res.json();
        expect(body.code).toBe("NOT_ENOUGH_CREDITS");
        expect(body.error).toContain(`${credits} credits`);
        expect(body.error).toContain(perLead);
        expect(mockCheckCredits).toHaveBeenCalledWith("team-1", credits);
        expect(mockEnqueue).not.toHaveBeenCalled();
    });

    it("without a sequence, asks no credits for leads that already have an email of this campaign", async () => {
        mockEnrollCampaignLeads.mockResolvedValue({ ok: false, code: "NO_SEQUENCE", error: "no sequence" });
        mockPrisma.lead.count.mockImplementation(async ({ where }: any) => (where.emails ? 1 : 3));
        const res = await call();
        expect(mockPrisma.lead.count).toHaveBeenCalledWith({ where: { campaignId: "campaign-1", teamId: "team-1", emails: { none: { campaignId: "campaign-1" } } } });
        expect(mockCheckCredits).toHaveBeenCalledWith("team-1", 4);
        expect(await res.json()).toMatchObject({ mode: "launch", leads: 1 });
    });

    it("leaves the campaign a draft when the job cannot be queued", async () => {
        mockEnrollCampaignLeads.mockResolvedValue({ ok: false, code: "NO_SEQUENCE", error: "no sequence" });
        mockEnqueue.mockRejectedValueOnce(new Error("db down"));
        expect((await call()).status).toBe(500);
        expect(mockPrisma.campaign.update).not.toHaveBeenCalled();
    });

    it("refuses to start an empty campaign (no sequence, no leads) instead of drafting to arbitrary team leads", async () => {
        mockEnrollCampaignLeads.mockResolvedValue({ ok: false, code: "NO_SEQUENCE", error: "no sequence" });
        mockPrisma.lead.count.mockResolvedValue(0);
        const res = await call();
        expect(res.status).toBe(400);
        expect(mockEnqueue).not.toHaveBeenCalled();
        expect(mockPrisma.campaign.update).not.toHaveBeenCalled();
    });

    it.each(["UNSUPPORTED_STEP", "BANNED_WORDS"])("surfaces an unrunnable sequence (%s) as a 400 instead of silently drafting", async (code) => {
        mockEnrollCampaignLeads.mockResolvedValue({ ok: false, code, error: "step 2 unsupported" });
        const res = await call();
        const body = await res.json();
        expect(res.status).toBe(400);
        expect(body.error).toBe("step 2 unsupported");
        expect(mockEnqueue).not.toHaveBeenCalled();
        expect(mockPrisma.campaign.update).not.toHaveBeenCalled();
    });
});
