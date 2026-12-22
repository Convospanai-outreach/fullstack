import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma } = vi.hoisted(() => ({
    mockPrisma: {
        campaign: { findFirst: vi.fn(), update: vi.fn() },
        lead: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), count: vi.fn() },
        leadDataSource: { create: vi.fn() },
        $executeRaw: vi.fn(),
    },
}));

const { recordCaptureConsent } = vi.hoisted(() => ({ recordCaptureConsent: vi.fn().mockResolvedValue(true) }));
vi.mock("@/modules/inbox/replySubsequenceService", () => ({ onLeadHumanAction: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/modules/governance/captureConsent", () => ({ recordCaptureConsent }));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/modules/whatsapp/ConsentService", () => ({
    ConsentService: { recordConsent: vi.fn() },
    ConsentMethod: { WEB_FORM: "WEB_FORM" },
}));

import { csvIngestionService } from "./csvIngestionService";

const CSV = "email,fullName\nlead@example.com,Test Lead\n";

describe("csvIngestionService.processCSV - cross-tenant campaign scoping", () => {
    beforeEach(() => vi.clearAllMocks());

    it("drops a campaignId that doesn't belong to the importing team instead of linking leads to it", async () => {
        mockPrisma.campaign.findFirst.mockResolvedValue(null); // campaign belongs to another team
        mockPrisma.lead.findFirst.mockResolvedValue(null);
        mockPrisma.lead.create.mockResolvedValue({ id: "lead-1" });

        const result = await csvIngestionService.processCSV(CSV, "team-a", undefined, "campaign-from-team-b");

        expect(mockPrisma.campaign.findFirst).toHaveBeenCalledWith({
            where: { id: "campaign-from-team-b", teamId: "team-a" },
            select: { id: true },
        });
        expect(mockPrisma.lead.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ campaignId: undefined }),
        });
        expect(result.success).toBe(true);
    });

    it("links leads to campaignId when it does belong to the importing team", async () => {
        mockPrisma.campaign.findFirst.mockResolvedValue({ id: "campaign-1" });
        mockPrisma.lead.findFirst.mockResolvedValue(null);
        mockPrisma.lead.create.mockResolvedValue({ id: "lead-1" });
        mockPrisma.lead.count.mockResolvedValue(1);
        mockPrisma.campaign.update.mockResolvedValue({});

        await csvIngestionService.processCSV(CSV, "team-a", undefined, "campaign-1");

        expect(mockPrisma.lead.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ campaignId: "campaign-1" }),
        });
    });
});

describe("csvIngestionService.processCSV - domain capture", () => {
    beforeEach(() => vi.clearAllMocks());

    it("derives domain from an explicit domain/website column when present", async () => {
        mockPrisma.lead.findFirst.mockResolvedValue(null);
        mockPrisma.lead.create.mockResolvedValue({ id: "lead-1" });

        const csv = "email,fullName,website\nlead@example.com,Test Lead, HTTPS://WWW.Acme.Example.:443/about \n";
        await csvIngestionService.processCSV(csv, "team-a");

        expect(mockPrisma.lead.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ domain: "acme.example" }),
        });
    });

    it("falls back to the row's email domain when no explicit domain column exists", async () => {
        mockPrisma.lead.findFirst.mockResolvedValue(null);
        mockPrisma.lead.create.mockResolvedValue({ id: "lead-1" });

        await csvIngestionService.processCSV(CSV, "team-a");

        expect(mockPrisma.lead.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ domain: "example.com" }),
        });
    });

    it("never derives a domain by guessing from the company-name text", async () => {
        mockPrisma.lead.findFirst.mockResolvedValue(null);
        mockPrisma.lead.create.mockResolvedValue({ id: "lead-1" });

        // "lead@localhost" has no dot in its host part, so extractDomainFromEmail
        // yields null - with no explicit domain column either, company alone must
        // never produce a domain guess (the exact failure mode this field replaces).
        const csv = "email,fullName,company\nlead@localhost,Test Lead,Acme Corp\n";
        await csvIngestionService.processCSV(csv, "team-a");

        const call = mockPrisma.lead.create.mock.calls[0]?.[0];
        expect(call.data.domain).toBeFalsy();
    });
});

describe("csvIngestionService.processCSV - row count cap", () => {
    beforeEach(() => vi.clearAllMocks());

    it("rejects a CSV with more rows than the cap instead of processing it row by row", async () => {
        const rows = Array.from({ length: 5001 }, (_, i) => `lead${i}@example.com,Lead ${i}`);
        const bigCsv = ["email,fullName", ...rows].join("\n");

        const result = await csvIngestionService.processCSV(bigCsv, "team-a");

        expect(result.success).toBe(false);
        expect(result.errors[0]?.message).toMatch(/too many rows/i);
        expect(mockPrisma.lead.findFirst).not.toHaveBeenCalled();
        expect(mockPrisma.lead.create).not.toHaveBeenCalled();
    });
});

describe("csvIngestionService.processCSV - LinkedIn URLs", () => {
    beforeEach(() => vi.clearAllMocks());

    const LI_CSV = "email,fullName,linkedin\njane@acme.example,Jane Doe,http://www.linkedin.com/in/Jane-Doe\n";

    it("stores the profile URL in the standard form", async () => {
        mockPrisma.lead.findFirst.mockResolvedValue(null);
        mockPrisma.lead.create.mockResolvedValue({ id: "lead-1" });

        await csvIngestionService.processCSV(LI_CSV, "team-a");

        expect(mockPrisma.lead.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ linkedIn: "https://www.linkedin.com/in/jane-doe/" }),
        });
    });

    it("gives a lead the extension captured (same profile, no email yet) its email instead of adding it twice", async () => {
        mockPrisma.lead.findFirst
            .mockResolvedValueOnce(null) // no lead with this email
            .mockResolvedValueOnce({ id: "lead-captured", email: null, domain: null });
        mockPrisma.lead.update.mockResolvedValue({});

        const result = await csvIngestionService.processCSV(LI_CSV, "team-a");

        expect(mockPrisma.lead.findFirst).toHaveBeenLastCalledWith({
            where: { teamId: "team-a", linkedIn: "https://www.linkedin.com/in/jane-doe/", email: null },
        });
        expect(mockPrisma.lead.update).toHaveBeenCalledWith({
            where: { id: "lead-captured" },
            data: { email: "jane@acme.example", domain: "acme.example" },
        });
        expect(mockPrisma.lead.create).not.toHaveBeenCalled();
        expect(result.created).toBe(1);
    });
});

describe("csvIngestionService.processCSV - per-row consent columns", () => {
    const CONSENT_CSV = [
        "email,fullName,consent,consent proof",
        "yes@acme.example,Yes Person,yes,Signed form 14 March",
        "no@acme.example,No Person,no,",
        "blank@acme.example,Blank Person,,",
    ].join("\n");

    beforeEach(() => {
        vi.clearAllMocks();
        mockPrisma.lead.findFirst.mockResolvedValue(null);
        mockPrisma.lead.create.mockImplementation(async ({ data }: any) => ({ id: `id-${data.email}` }));
        recordCaptureConsent.mockResolvedValue(true);
    });

    it("records consent only for rows whose consent cell says yes, with the row's proof", async () => {
        const result = await csvIngestionService.processCSV(CONSENT_CSV, "team-a", undefined, undefined, { userId: "u1", hasConsent: false });

        expect(result.created).toBe(3);
        expect(recordCaptureConsent).toHaveBeenCalledTimes(1);
        expect(recordCaptureConsent).toHaveBeenCalledWith(expect.objectContaining({
            leadId: "id-yes@acme.example",
            userId: "u1",
            method: "WEB_FORM",
            channel: "EMAIL",
            proof: "Signed form 14 March",
        }));
    });

    it("falls back to naming the column as the proof when the row has no proof cell", async () => {
        await csvIngestionService.processCSV("email,consent\nyes@acme.example,true\n", "team-a");

        expect(recordCaptureConsent.mock.calls[0]![0].proof).toBe("CSV import: consent column said yes");
    });

    it("records consent for a lead that already exists when its row says yes", async () => {
        mockPrisma.lead.findFirst.mockResolvedValue({ id: "lead-old", email: "yes@acme.example", domain: "acme.example" });

        await csvIngestionService.processCSV("email,consent\nyes@acme.example,yes\n", "team-a");

        expect(recordCaptureConsent).toHaveBeenCalledWith(expect.objectContaining({ leadId: "lead-old" }));
        expect(mockPrisma.lead.create).not.toHaveBeenCalled();
    });

    it("saves a new address on an existing lead before recording its consent", async () => {
        // The database marks a suppressed address do-not-contact on save, and consent capture reads that status.
        mockPrisma.lead.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "lead-1", email: null });
        await csvIngestionService.processCSV("email,linkedin,consent\nyes@acme.example,https://linkedin.com/in/a-person/,yes\n", "team-a");

        expect(mockPrisma.lead.update.mock.invocationCallOrder[0]!).toBeLessThan(recordCaptureConsent.mock.invocationCallOrder[0]!);
    });

    it("records nothing when there is no consent column", async () => {
        await csvIngestionService.processCSV("email,fullName\nyes@acme.example,A\n", "team-a");

        expect(recordCaptureConsent).not.toHaveBeenCalled();
    });

    it("keeps the importer's whole-file attestation working for new leads", async () => {
        await csvIngestionService.processCSV("email,fullName\nnew@acme.example,New Person\n", "team-a", undefined, undefined, { userId: "u1", hasConsent: true });

        expect(recordCaptureConsent).toHaveBeenCalledWith(expect.objectContaining({ leadId: "id-new@acme.example", userId: "u1", notes: "Attested by importer during CSV import" }));
    });
});

describe("csvIngestionService.processCSV - rows with a LinkedIn profile but no email", () => {
    const ROW = "email,fullName,linkedin,consent\n,No Email,https://linkedin.com/in/no-email-person/,yes\n";
    const PROFILE = "https://www.linkedin.com/in/no-email-person/";

    beforeEach(() => {
        vi.clearAllMocks();
        mockPrisma.lead.findFirst.mockResolvedValue(null);
        mockPrisma.lead.create.mockResolvedValue({ id: "lead-1" });
    });

    it("keeps the row, matched on the profile, with no consent recorded", async () => {
        const result = await csvIngestionService.processCSV(ROW, "team-a", undefined, undefined, { userId: "u", hasConsent: true });

        expect(result).toMatchObject({ created: 1, skipped: 0 });
        expect(mockPrisma.lead.findFirst).toHaveBeenCalledTimes(1);
        expect(mockPrisma.lead.findFirst).toHaveBeenCalledWith({ where: { teamId: "team-a", linkedIn: PROFILE } });
        const data = mockPrisma.lead.create.mock.calls[0]![0].data;
        expect(data).toMatchObject({ linkedIn: PROFILE, source: "csv_import" });
        expect(data.email).toBeUndefined();
        expect(recordCaptureConsent).not.toHaveBeenCalled();
    });

    it("does not add or change a person already held", async () => {
        mockPrisma.lead.findFirst.mockResolvedValue({ id: "lead-1", email: "held@example.com", linkedIn: PROFILE });

        await expect(csvIngestionService.processCSV(ROW, "team-a")).resolves.toMatchObject({ created: 0, skipped: 1 });
        expect(mockPrisma.lead.create).not.toHaveBeenCalled();
        expect(mockPrisma.lead.update).not.toHaveBeenCalled();
        expect(recordCaptureConsent).not.toHaveBeenCalled();
    });

    it("still rejects a row with neither", async () => {
        const result = await csvIngestionService.processCSV("email,fullName,linkedin\n,Nobody,https://linkedin.com/company/acme\n", "team-a");

        expect(result).toMatchObject({ created: 0, skipped: 1 });
        expect(mockPrisma.lead.create).not.toHaveBeenCalled();
    });
});

describe("csvIngestionService.processCSV - company, industry and size columns", () => {
    /** What the merge in the database is given: the row's details and the lead. That it keeps the rest is in the .db test. */
    const factsAdded = () => mockPrisma.$executeRaw.mock.calls.map(([, facts, leadId]) => [JSON.parse(facts), leadId]);
    const csv = "Full Name,Company Name,Industry,Company Size,Email\nJane Doe,Acme,Facility Services,51-200,jane@acme.example\n";
    beforeEach(() => {
        vi.clearAllMocks();
        mockPrisma.lead.create.mockResolvedValue({ id: "lead-1" });
    });

    it("keeps the person's name, the company, its industry and its size", async () => {
        mockPrisma.lead.findFirst.mockResolvedValue(null);

        await csvIngestionService.processCSV(csv, "team-a");

        expect(mockPrisma.lead.create.mock.calls[0]![0].data).toMatchObject({
            fullName: "Jane Doe", company: "Acme", enrichedData: { industry: "Facility Services", company_size: "51-200" },
        });
    });

    it("writes no company details when the file has none", async () => {
        mockPrisma.lead.findFirst.mockResolvedValue(null);

        await csvIngestionService.processCSV("email,fullName\njane@acme.example,Jane\n", "team-a");

        expect(mockPrisma.lead.create.mock.calls[0]![0].data).not.toHaveProperty("enrichedData");
    });

    it("adds them to a saved lead that gets its email from the file, also without a campaign", async () => {
        mockPrisma.lead.findFirst
            .mockResolvedValueOnce(null) // no lead with this email
            .mockResolvedValueOnce({ id: "lead-captured", email: null, domain: null });
        const withProfile = "Email,LinkedIn,Industry,Company Size\njane@acme.example,https://www.linkedin.com/in/jane-doe/,Facility Services,51-200\n";

        await csvIngestionService.processCSV(withProfile, "team-a");

        expect(mockPrisma.lead.update).toHaveBeenCalledExactlyOnceWith({
            where: { id: "lead-captured" },
            data: { email: "jane@acme.example", domain: "acme.example" },
        });
        expect(factsAdded()).toEqual([[{ industry: "Facility Services", company_size: "51-200" }, "lead-captured"]]);
    });

    it("adds them to a saved lead when the file adds it to a campaign", async () => {
        mockPrisma.campaign.findFirst.mockResolvedValue({ id: "campaign-1" });
        mockPrisma.lead.findFirst.mockResolvedValue({ id: "lead-old", email: "jane@acme.example" });

        await csvIngestionService.processCSV(csv, "team-a", undefined, "campaign-1");

        expect(factsAdded()).toEqual([[{ industry: "Facility Services", company_size: "51-200" }, "lead-old"]]);
        expect(mockPrisma.lead.update.mock.calls[0]![0].data).not.toHaveProperty("enrichedData");
    });
});
