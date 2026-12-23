import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetCurrentContext, mockCheckRole, mockPrisma } = vi.hoisted(() => ({
    mockGetCurrentContext: vi.fn(),
    mockCheckRole: vi.fn().mockResolvedValue(true),
    mockPrisma: {
        lead: { findFirst: vi.fn(), update: vi.fn(), create: vi.fn(), count: vi.fn() },
        campaign: { findFirst: vi.fn(), update: vi.fn() },
    },
}));

vi.mock("@/lib/auth", () => ({ getCurrentContext: mockGetCurrentContext }));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/permissions", () => ({ checkTeamPermission: mockCheckRole, TeamRole: { MEMBER: "member" } }));
const { recordCaptureConsent } = vi.hoisted(() => ({ recordCaptureConsent: vi.fn().mockResolvedValue(true) }));
vi.mock("@/modules/governance/captureConsent", () => ({ recordCaptureConsent }));

import { POST } from "./route";

function csvRequest(body: unknown) {
    return new Request("http://localhost/api/upload/csv", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
    }) as any;
}

describe("POST /api/upload/csv", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGetCurrentContext.mockResolvedValue({ userId: "user-1", teamId: "team-a" });
        mockPrisma.lead.findFirst.mockResolvedValue(null);
        mockPrisma.lead.create.mockResolvedValue({ id: "lead-1" });
        mockPrisma.lead.count.mockResolvedValue(1);
        mockPrisma.campaign.update.mockResolvedValue({ id: "campaign-1" });
    });

    it("drops a campaignId that doesn't belong to the caller's team instead of linking leads to it", async () => {
        mockPrisma.campaign.findFirst.mockResolvedValue(null); // campaign belongs to another team

        await POST(
            csvRequest({ csv: "email\nfoo@example.com", campaignId: "campaign-from-team-b" })
        );

        expect(mockPrisma.campaign.findFirst).toHaveBeenCalledWith({
            where: { id: "campaign-from-team-b", teamId: "team-a" },
            select: { id: true },
        });
        expect(mockPrisma.lead.create).toHaveBeenCalledWith({
            data: expect.not.objectContaining({ campaignId: expect.anything() }),
        });
        expect(mockPrisma.campaign.update).not.toHaveBeenCalled();
    });

    it("links leads to a campaignId that belongs to the caller's own team", async () => {
        mockPrisma.campaign.findFirst.mockResolvedValue({ id: "campaign-1" });

        await POST(
            csvRequest({ csv: "email\nfoo@example.com", campaignId: "campaign-1" })
        );

        expect(mockPrisma.lead.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ campaignId: "campaign-1" }),
        });
        expect(mockPrisma.campaign.update).toHaveBeenCalledWith({
            where: { id: "campaign-1" },
            data: { targetCount: 1 },
        });
    });

    it("gives a lead the extension captured (same profile, no email yet) its email instead of adding it twice", async () => {
        mockPrisma.lead.findFirst
            .mockResolvedValueOnce(null) // no lead with this email
            .mockResolvedValueOnce({ id: "lead-captured", email: null });
        mockPrisma.lead.update.mockResolvedValue({});

        await POST(csvRequest({ csv: "email,linkedin\njane@acme.example,http://www.linkedin.com/in/Jane-Doe" }));

        expect(mockPrisma.lead.findFirst).toHaveBeenLastCalledWith({
            where: { teamId: "team-a", linkedIn: "https://www.linkedin.com/in/jane-doe/", email: null },
        });
        expect(mockPrisma.lead.update).toHaveBeenCalledWith({
            where: { id: "lead-captured" },
            data: expect.objectContaining({ email: "jane@acme.example", linkedIn: "https://www.linkedin.com/in/jane-doe/" }),
        });
        expect(mockPrisma.lead.create).not.toHaveBeenCalled();
    });

    describe("consent columns", () => {
        beforeEach(() => {
            mockPrisma.lead.create.mockImplementation(async ({ data }: any) => ({ id: `id-${data.email}` }));
            recordCaptureConsent.mockResolvedValue(true);
        });

        it("records consent only for rows whose consent cell says yes, with the row's proof and the importing user", async () => {
            const csv = ["email,fullName,consent,consent proof", "yes@acme.example,Yes,yes,Signed form 14 March", "no@acme.example,No,no,", "blank@acme.example,Blank,,"].join("\n");

            await POST(csvRequest({ csv }));

            expect(recordCaptureConsent).toHaveBeenCalledTimes(1);
            expect(recordCaptureConsent).toHaveBeenCalledWith(expect.objectContaining({
                leadId: "id-yes@acme.example",
                userId: "user-1",
                channel: "EMAIL",
                proof: "Signed form 14 March",
            }));
        });

        it("names the column as the proof when the row has no proof cell", async () => {
            await POST(csvRequest({ csv: "email,consent\nyes@acme.example,true" }));

            expect(recordCaptureConsent.mock.calls[0]![0].proof).toBe("CSV import: consent column said yes");
        });

        it("records consent for a lead that already exists when its row says yes", async () => {
            mockPrisma.lead.findFirst.mockResolvedValue({ id: "lead-old", email: "yes@acme.example" });
            mockPrisma.lead.update.mockResolvedValue({});

            await POST(csvRequest({ csv: "email,consent\nyes@acme.example,yes" }));

            expect(recordCaptureConsent).toHaveBeenCalledWith(expect.objectContaining({ leadId: "lead-old" }));
        });

        it("saves a new address on an existing lead before recording its consent", async () => {
            // The database marks a suppressed address do-not-contact on save, and consent capture reads that status.
            mockPrisma.lead.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "lead-1", email: null });
            await POST(csvRequest({ csv: "email,linkedin,consent\nyes@acme.example,https://linkedin.com/in/a-person,yes" }));

            expect(mockPrisma.lead.update.mock.invocationCallOrder[0]!).toBeLessThan(recordCaptureConsent.mock.invocationCallOrder[0]!);
        });

        it("records nothing when there is no consent column", async () => {
            await POST(csvRequest({ csv: "email,fullName\nyes@acme.example,A" }));

            expect(recordCaptureConsent).not.toHaveBeenCalled();
        });
    });

    it("rejects an unauthenticated caller before touching any lead data", async () => {
        mockGetCurrentContext.mockResolvedValue({ userId: null, teamId: null });

        const res = await POST(csvRequest({ csv: "email\nfoo@example.com" }));

        expect(res.status).toBe(401);
        expect(mockPrisma.lead.create).not.toHaveBeenCalled();
    });

    it("refuses a view-only member", async () => {
        mockCheckRole.mockResolvedValueOnce(false);

        const res = await POST(csvRequest({ csv: "email\nfoo@example.com" }));

        expect(res.status).toBe(403);
        expect(mockCheckRole).toHaveBeenCalledWith("user-1", "team-a", "member");
        expect(mockPrisma.lead.create).not.toHaveBeenCalled();
    });

    describe("company, industry and size columns", () => {
        const csv = "Full Name,Company Name,Industry,Company Size,Email\nJane Doe,Acme,Facility Services,51-200,jane@acme.example";
        const details = { industry: "Facility Services", company_size: "51-200" };

        it("keeps the person's name, the company, its industry and its size", async () => {
            await POST(csvRequest({ csv }));

            expect(mockPrisma.lead.create.mock.calls[0]![0].data).toMatchObject({ fullName: "Jane Doe", company: "Acme", enrichedData: details });
        });

        it("writes no company details when the file has none", async () => {
            await POST(csvRequest({ csv: "email\njane@acme.example" }));

            expect(mockPrisma.lead.create.mock.calls[0]![0].data).not.toHaveProperty("enrichedData");
        });

        it("adds them to what a saved lead already has", async () => {
            mockPrisma.lead.findFirst.mockResolvedValue({ id: "lead-old", email: "jane@acme.example", enrichedData: { industry: "Old", websiteSignals: { domain: "acme.example" } } });
            mockPrisma.lead.update.mockResolvedValue({});

            await POST(csvRequest({ csv }));

            expect(mockPrisma.lead.update.mock.calls[0]![0].data.enrichedData).toEqual({ ...details, websiteSignals: { domain: "acme.example" } });
        });
    });
});

describe("POST /api/upload/csv - rows with a LinkedIn profile but no email", () => {
    const csv = "email,fullName,linkedin,consent\n,No Email,https://linkedin.com/in/no-email-person,yes";
    const PROFILE = "https://www.linkedin.com/in/no-email-person/";

    beforeEach(() => {
        vi.clearAllMocks();
        mockGetCurrentContext.mockResolvedValue({ userId: "user-1", teamId: "team-a" });
        mockPrisma.lead.findFirst.mockResolvedValue(null);
        mockPrisma.lead.create.mockResolvedValue({ id: "lead-1" });
    });

    it("keeps the row, matched on the profile, with no consent recorded", async () => {
        const body = await (await POST(csvRequest({ csv }))).json();

        expect(body).toMatchObject({ created: 1, skipped: 0 });
        expect(mockPrisma.lead.findFirst).toHaveBeenCalledTimes(1);
        expect(mockPrisma.lead.findFirst).toHaveBeenCalledWith({ where: { teamId: "team-a", linkedIn: PROFILE } });
        const data = mockPrisma.lead.create.mock.calls[0]![0].data;
        expect(data).toMatchObject({ linkedIn: PROFILE, source: "csv_import" });
        expect(data.email).toBeUndefined();
        expect(recordCaptureConsent).not.toHaveBeenCalled();
    });

    it("says why a row with neither was not added", async () => {
        const body = await (await POST(csvRequest({ csv: "email,fullName\n,Nobody" }))).json();

        expect(body).toMatchObject({ created: 0, skipped: 1 });
        expect(body.errors[0].message).toContain("email address or a LinkedIn profile URL");
        expect(mockPrisma.lead.create).not.toHaveBeenCalled();
    });
});
