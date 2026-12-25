import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetCurrentContext, mockPrisma } = vi.hoisted(() => ({
    mockGetCurrentContext: vi.fn(),
    mockPrisma: {
        lead: { findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn(), create: vi.fn(), count: vi.fn() },
        campaign: { findFirst: vi.fn() },
    },
}));

vi.mock("@/lib/auth", () => ({ getCurrentContext: mockGetCurrentContext }));
vi.mock("@/lib/permissions", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/permissions")>()), checkTeamPermission: vi.fn().mockResolvedValue(true) }));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
const { recordCaptureConsent } = vi.hoisted(() => ({ recordCaptureConsent: vi.fn().mockResolvedValue(true) }));
vi.mock("@/modules/governance/captureConsent", () => ({ recordCaptureConsent }));

import { GET, POST } from "./route";

function getRequest(query: string) {
    return new Request(`http://localhost/api/leads${query}`) as any;
}

const FOREIGN_CAMPAIGN_ID = "11111111-1111-4111-8111-111111111111";
const OWN_CAMPAIGN_ID = "22222222-2222-4222-8222-222222222222";

function postRequest(body: unknown) {
    return new Request("http://localhost/api/leads", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
    }) as any;
}

describe("POST /api/leads - campaignId team scoping", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGetCurrentContext.mockResolvedValue({ userId: "user-1", teamId: "team-a" });
        mockPrisma.lead.findFirst.mockResolvedValue(null);
        mockPrisma.lead.create.mockResolvedValue({ id: "lead-1" });
        mockPrisma.lead.update.mockResolvedValue({ id: "lead-1" });
    });

    it("drops a campaignId that doesn't belong to the caller's team instead of linking the lead to it", async () => {
        mockPrisma.campaign.findFirst.mockResolvedValue(null); // belongs to another team

        await POST(postRequest({ email: "foo@example.com", campaignId: FOREIGN_CAMPAIGN_ID }));

        expect(mockPrisma.campaign.findFirst).toHaveBeenCalledWith({
            where: { id: FOREIGN_CAMPAIGN_ID, teamId: "team-a" },
            select: { id: true },
        });
        expect(mockPrisma.lead.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ campaignId: null }),
        });
    });

    it("links the lead to a campaignId that belongs to the caller's own team", async () => {
        mockPrisma.campaign.findFirst.mockResolvedValue({ id: OWN_CAMPAIGN_ID });

        await POST(postRequest({ email: "foo@example.com", campaignId: OWN_CAMPAIGN_ID }));

        expect(mockPrisma.lead.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ campaignId: OWN_CAMPAIGN_ID }),
        });
    });

    it("rejects an unauthenticated caller before touching any lead data", async () => {
        mockGetCurrentContext.mockResolvedValue({ userId: null, teamId: null });

        const res = await POST(postRequest({ email: "foo@example.com", campaignId: OWN_CAMPAIGN_ID }));

        expect(res.status).toBe(401);
        expect(mockPrisma.lead.create).not.toHaveBeenCalled();
        expect(mockPrisma.campaign.findFirst).not.toHaveBeenCalled();
    });
});

describe("GET /api/leads - pipelineState/unassignedOnly/domain filters", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGetCurrentContext.mockResolvedValue({ userId: "user-1", teamId: "team-a" });
        mockPrisma.lead.findMany.mockResolvedValue([]);
        mockPrisma.lead.count.mockResolvedValue(0);
    });

    it("filters by pipelineState when given, so a campaign can be scoped to leads dropped at a specific funnel stage", async () => {
        await GET(getRequest("?pipelineState=WARM"));

        expect(mockPrisma.lead.findMany).toHaveBeenCalledWith(
            expect.objectContaining({ where: expect.objectContaining({ teamId: "team-a", pipelineState: "WARM" }) })
        );
    });

    it("excludes leads already attached to a campaign when unassignedOnly=true", async () => {
        await GET(getRequest("?unassignedOnly=true"));

        expect(mockPrisma.lead.findMany).toHaveBeenCalledWith(
            expect.objectContaining({ where: expect.objectContaining({ campaignId: null }) })
        );
    });

    it("scopes to a single account by normalized domain", async () => {
        await GET(getRequest("?domain=Acme.Example"));

        expect(mockPrisma.lead.findMany).toHaveBeenCalledWith(
            expect.objectContaining({ where: expect.objectContaining({ domain: "acme.example" }) })
        );
    });

    it("ignores a syntactically invalid domain instead of erroring", async () => {
        await GET(getRequest("?domain=not a domain"));

        const call = mockPrisma.lead.findMany.mock.calls[0]?.[0];
        expect(call.where.domain).toBeUndefined();
    });
});

describe("POST /api/leads - consent on manual create", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGetCurrentContext.mockResolvedValue({ userId: "user-1", teamId: "team-a" });
        mockPrisma.lead.findFirst.mockResolvedValue(null);
        mockPrisma.lead.create.mockResolvedValue({ id: "lead-1" });
        mockPrisma.lead.update.mockResolvedValue({ id: "lead-1" });
        recordCaptureConsent.mockResolvedValue(true);
    });

    it("writes a ledger row for the entering user with the given proof when consent is asserted", async () => {
        await POST(postRequest({ email: "a@acme.example", consentObtained: true, consentProof: "Met at the 3 March expo, said yes to emails" }));

        expect(recordCaptureConsent).toHaveBeenCalledWith(expect.objectContaining({
            leadId: "lead-1",
            userId: "user-1",
            channel: "EMAIL",
            proof: "Met at the 3 March expo, said yes to emails",
        }));
        // The proof lives on the ledger row, never on the lead (Lead has no such column).
        expect(mockPrisma.lead.create.mock.calls[0]![0].data).not.toHaveProperty("consentProof");
        expect(mockPrisma.lead.create.mock.calls[0]![0].data).not.toHaveProperty("consentObtained");
    });

    it("says it was recorded by a team member when no proof is given", async () => {
        await POST(postRequest({ email: "a@acme.example", consentObtained: true }));

        expect(recordCaptureConsent.mock.calls[0]![0].proof).toBe("Recorded by a team member when the lead was added");
    });

    it("writes nothing when consent is not asserted", async () => {
        await POST(postRequest({ email: "a@acme.example" }));
        await POST(postRequest({ email: "b@acme.example", consentObtained: false, consentProof: "ignored" }));

        expect(recordCaptureConsent).not.toHaveBeenCalled();
    });

    it("records consent on an existing lead the same way when the form is submitted again with consent", async () => {
        mockPrisma.lead.findFirst.mockResolvedValue({ id: "lead-old", email: "a@acme.example" });
        mockPrisma.lead.update.mockResolvedValue({ id: "lead-old" });

        await POST(postRequest({ email: "a@acme.example", consentObtained: true }));

        expect(recordCaptureConsent).toHaveBeenCalledWith(expect.objectContaining({ leadId: "lead-old" }));
    });
});

describe("POST /api/leads - adding a lead that already exists keeps its saved data", () => {
    const saved = {
        id: "lead-old", email: "a@acme.example", company: "Acme", jobTitle: "CEO", linkedIn: "https://www.linkedin.com/in/a/",
        status: "DNC", pipelineState: "HOT", value: 5000,
    };
    const written = () => mockPrisma.lead.update.mock.calls[0]![0].data;

    beforeEach(() => {
        vi.clearAllMocks();
        mockGetCurrentContext.mockResolvedValue({ userId: "user-1", teamId: "team-a" });
        mockPrisma.lead.findFirst.mockResolvedValue(saved);
        mockPrisma.lead.update.mockResolvedValue({ id: "lead-old" });
        mockPrisma.lead.create.mockResolvedValue({ id: "lead-new" });
    });

    it("keeps status and value the caller did not send, and does not write the stage", async () => {
        mockPrisma.lead.findFirst.mockResolvedValue({ ...saved, status: "REPLIED" });

        await POST(postRequest({ email: "a@acme.example" }));

        expect(written()).toMatchObject({ status: "REPLIED", value: 5000 });
        expect(written()).not.toHaveProperty("pipelineState");
    });

    it.each(["DNC", "OPT_OUT", "STOPPED"])("keeps %s even when the caller sends another status", async (status) => {
        mockPrisma.lead.findFirst.mockResolvedValue({ ...saved, status });

        await POST(postRequest({ email: "a@acme.example", status: "NEW" }));

        expect(written().status).toBe(status);
    });

    it("applies values the caller does send", async () => {
        mockPrisma.lead.findFirst.mockResolvedValue({ ...saved, status: "NEW" });

        await POST(postRequest({ email: "a@acme.example", status: "CONTACTED", pipelineState: "COORDINATING", value: 10 }));

        expect(written()).toMatchObject({ status: "CONTACTED", pipelineState: "COORDINATING", value: 10 });
        expect(written().leadActivities.create).toMatchObject({ type: "STAGE_CHANGED", title: "Hot to Meeting Coordination: set when the lead was added", createdBy: "user-1" });
        // Written only while status and stage are still the ones it read.
        expect(mockPrisma.lead.update.mock.calls[0]![0].where).toEqual({ id: "lead-old", status: "NEW", pipelineState: "HOT" });
    });

    it.each([
        ["HOT", "WARM"],
        ["CLOSED_WON", "COORDINATING"],
        ["CLOSED_LOST", "HOT"],
    ])("a %s lead sent with stage %s does not write the stage, so a move made meanwhile stays", async (stage, sent) => {
        mockPrisma.lead.findFirst.mockResolvedValue({ ...saved, status: "NEW", pipelineState: stage });

        await POST(postRequest({ email: "a@acme.example", pipelineState: sent }));

        expect(written()).not.toHaveProperty("pipelineState");
        expect(written()).not.toHaveProperty("leadActivities");
    });

    it("does not blank saved details with empty form fields", async () => {
        await POST(postRequest({ email: "a@acme.example", company: "", jobTitle: "", linkedIn: "" }));

        expect(written()).toMatchObject({ company: "Acme", jobTitle: "CEO", linkedIn: saved.linkedIn });
    });

    it("does not overwrite saved details with whitespace-only fields", async () => {
        await POST(postRequest({ email: "a@acme.example", company: "   ", jobTitle: " ", linkedIn: "  " }));

        expect(written()).toMatchObject({ company: "Acme", jobTitle: "CEO", linkedIn: saved.linkedIn });
    });

    it("keeps saved tags when the caller sends an empty list", async () => {
        mockPrisma.lead.findFirst.mockResolvedValue({ ...saved, tags: ["vip"] });

        await POST(postRequest({ email: "a@acme.example", tags: [] }));

        expect(written().tags).toEqual(["vip"]);
    });

    it("writes only while the status is still the one it read", async () => {
        mockPrisma.lead.findFirst.mockResolvedValue({ ...saved, status: "NEW" });

        await POST(postRequest({ email: "a@acme.example", status: "CONTACTED" }));

        expect(mockPrisma.lead.update.mock.calls[0]![0].where).toEqual({ id: "lead-old", status: "NEW" });
    });

    it("still starts a new lead as NEW, COLD and zero value", async () => {
        mockPrisma.lead.findFirst.mockResolvedValue(null);

        await POST(postRequest({ email: "new@acme.example" }));

        expect(mockPrisma.lead.create.mock.calls[0]![0].data).toMatchObject({ status: "NEW", pipelineState: "COLD", value: 0 });
        expect(mockPrisma.lead.create.mock.calls[0]![0].data).not.toHaveProperty("leadActivities");
    });

    it("logs who added a new lead at a later stage", async () => {
        mockPrisma.lead.findFirst.mockResolvedValue(null);

        await POST(postRequest({ email: "new@acme.example", pipelineState: "WARM" }));

        expect(mockPrisma.lead.create.mock.calls[0]![0].data).toMatchObject({
            pipelineState: "WARM",
            leadActivities: { create: { title: "Cold to Warm: set when the lead was added", createdBy: "user-1", metadata: { cause: "PERSON" } } },
        });
    });
});
