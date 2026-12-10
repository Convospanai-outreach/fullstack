import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
    lead: { findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), count: vi.fn() },
    suppressionEntry: { findMany: vi.fn() },
    campaign: { findFirst: vi.fn(), update: vi.fn() },
    leadDataSource: { create: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ prisma: db }));
const rescore = vi.hoisted(() => vi.fn());
vi.mock("@/modules/icp-builder/service/icpFit", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/modules/icp-builder/service/icpFit")>()),
    rescoreIcpLeads: rescore,
}));

import { criteriaToFilter, importNetjanaContacts, netjanaConfigFor, refreshWebsiteSignals, searchFromIcp, toLeadFields, toStoredSignals } from "./netjanaData";

const person = { id: "1", full_name: "Asha Rao", email: "Asha@Example.com", company: "Example Estates", custom: { job_title: "Facility Head" } };

beforeEach(() => {
    vi.clearAllMocks();
    db.suppressionEntry.findMany.mockResolvedValue([]);
    db.lead.findFirst.mockResolvedValue(null);
    db.lead.create.mockResolvedValue({ id: "lead-1" });
    db.leadDataSource.create.mockResolvedValue({});
});
afterEach(() => vi.unstubAllEnvs());

describe("criteriaToFilter", () => {
    it("matches any value within a criterion and all criteria together", () => {
        const filter = criteriaToFilter({ industry: "Real Estate, Retail", role: "Facility", location: "" });
        expect(filter.op).toBe("and");
        expect(filter.rules).toHaveLength(2);
        expect(filter.rules[0]).toMatchObject({ op: "or", rules: [{ field: "industry", value: "Real Estate" }, { field: "industry", value: "Retail" }] });
        expect(filter.rules[1]).toMatchObject({ op: "or", rules: [{ field: "custom:job_title" }, { field: "department" }, { field: "seniority" }] });
    });

    it("stays within NetJana's 30 rule limit", () => {
        const many = Array.from({ length: 20 }, (_, i) => `v${i}`).join(",");
        const filter = criteriaToFilter({ industry: many, role: many, location: many });
        const count = filter.rules.reduce((n, g) => n + ("rules" in g ? g.rules.length : 1), 0);
        expect(count).toBeLessThanOrEqual(30);
    });
});

describe("searchFromIcp", () => {
    it("searches for the budget owner as well as the buyer", () => {
        expect(searchFromIcp({ industries: ["Retail"], buyerTitles: ["Facility Head"], budgetOwners: ["COO", "Facility Head"] }).role).toBe("Facility Head, COO");
    });

    it("reads every shape an ICP is saved in", () => {
        const expected = { industry: "Retail", role: "Facility Head", location: "Pune" };
        expect(searchFromIcp({ industry: "Retail", role: "Facility Head", geographies: ["Pune"] })).toEqual(expected);
        expect(searchFromIcp({ industries: ["Retail"], buyerTitles: ["Facility Head"], geographies: ["Pune"] })).toEqual(expected);
        expect(searchFromIcp({ industries: ["Retail"], jobTitles: ["Facility Head"], geography: "Pune" })).toEqual(expected);
    });
});

describe("netjanaConfigFor", () => {
    it("gives the key only to named teams", () => {
        vi.stubEnv("NETJANA_URL", "http://netjana.test/");
        vi.stubEnv("NETJANA_DATA_API_KEY", "k");
        vi.stubEnv("NETJANA_DATA_TEAM_IDS", "team-a");
        expect(netjanaConfigFor("team-a")).toEqual({ url: "http://netjana.test", apiKey: "k" });
        expect(netjanaConfigFor("team-b")).toBeNull();
    });
});

describe("toLeadFields", () => {
    it("lowercases the email and takes the company website from it", () => {
        expect(toLeadFields(person)).toMatchObject({ email: "asha@example.com", domain: "example.com", jobTitle: "Facility Head" });
    });
});

describe("importNetjanaContacts", () => {
    it("creates a lead with no consent or lawful basis", async () => {
        await expect(importNetjanaContacts("team-a", [person])).resolves.toMatchObject({ created: 1 });
        const data = db.lead.create.mock.calls[0]![0].data;
        expect(data).toMatchObject({ teamId: "team-a", source: "netjana", email: "asha@example.com" });
        expect(data).not.toHaveProperty("lawfulBasis");
        expect(data).not.toHaveProperty("consentObtained");
    });

    it("skips people on the do-not-contact list", async () => {
        db.suppressionEntry.findMany.mockResolvedValue([{ email: "asha@example.com" }]);
        await expect(importNetjanaContacts("team-a", [person])).resolves.toMatchObject({ created: 0, doNotContact: 1 });
        expect(db.lead.create).not.toHaveBeenCalled();
    });

    it("changes nothing when the person is already held", async () => {
        db.lead.findFirst.mockResolvedValue({ id: "lead-1", fullName: "Asha", email: "asha@example.com", company: "Kept", domain: "example.com", jobTitle: "Kept" });
        await expect(importNetjanaContacts("team-a", [person])).resolves.toMatchObject({ created: 0, unchanged: 1 });
        expect(db.lead.update).not.toHaveBeenCalled();
    });

    it("matches an address already held in different capitals", async () => {
        await importNetjanaContacts("team-a", [person]);
        expect(db.lead.findFirst.mock.calls[0]![0].where.email).toEqual({ equals: "asha@example.com", mode: "insensitive" });
    });

    it("keeps going past a contact with a malformed field", async () => {
        const bad = { ...person, domain: 42 as unknown as string };
        await expect(importNetjanaContacts("team-a", [person, bad, person])).resolves.toMatchObject({ created: 3 });
    });

    it("updates the campaign's lead total", async () => {
        db.campaign.findFirst.mockResolvedValue({ id: "c1" });
        db.lead.count.mockResolvedValue(4);
        db.campaign.update.mockResolvedValue({ icpId: null });
        await importNetjanaContacts("team-a", [person], "c1");
        expect(db.campaign.update).toHaveBeenCalledWith({ where: { id: "c1" }, data: { targetCount: 4 }, select: { icpId: true } });
        expect(rescore).not.toHaveBeenCalled();
    });

    it("scores the leads it added against the campaign's ICP", async () => {
        db.campaign.findFirst.mockResolvedValue({ id: "c1" });
        db.lead.count.mockResolvedValue(1);
        db.campaign.update.mockResolvedValue({ icpId: "icp-1" });
        await importNetjanaContacts("team-a", [person], "c1");
        expect(rescore).toHaveBeenCalledWith("team-a", "icp-1", ["lead-1"]);
    });

    it("refuses another team's campaign", async () => {
        db.campaign.findFirst.mockResolvedValue(null);
        await expect(importNetjanaContacts("team-a", [person], "theirs")).rejects.toThrow("Campaign not found");
    });
});

describe("toStoredSignals", () => {
    it("keeps known signals with a yes/no answer and leaves out companies NetJana has not checked", () => {
        const stored = toStoredSignals({
            companies: [
                {
                    domain: "Acme.com",
                    signals: [
                        { signal_key: "hiring_open_roles", value: { present: true, number: 3 }, evidence_url: "https://acme.com/jobs", observed_at: "2026-12-01T00:00:00.000Z" },
                        { signal_key: "no_online_booking", value: { present: false }, observed_at: "2026-12-02T00:00:00.000Z" },
                        { signal_key: "made_up", value: { present: true } },
                        { signal_key: "blog_stale", value: null },
                    ],
                },
                { domain: "unchecked.com", signals: [] },
            ],
        });
        expect([...stored.keys()]).toEqual(["acme.com"]);
        expect(stored.get("acme.com")).toEqual({
            domain: "acme.com",
            checkedAt: "2026-12-02T00:00:00.000Z",
            values: {
                hiring_open_roles: { present: true, number: 3, evidenceUrl: "https://acme.com/jobs" },
                no_online_booking: { present: false, evidenceUrl: null },
            },
        });
    });
});

describe("refreshWebsiteSignals", () => {
    beforeEach(() => {
        vi.stubEnv("NETJANA_URL", "https://nj.test");
        vi.stubEnv("NETJANA_DATA_API_KEY", "k");
        vi.stubEnv("NETJANA_DATA_TEAM_IDS", "team-a");
    });
    afterEach(() => vi.unstubAllGlobals());

    it("stores what NetJana found on each lead at that company and re-scores them", async () => {
        db.lead.findMany.mockResolvedValue([
            { id: "l1", domain: "acme.com", enrichedData: { hunter: { score: 1 } }, campaign: { icpId: "icp-1" } },
            { id: "l2", domain: "other.com", enrichedData: null, campaign: null },
        ]);
        const fetchMock = vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ companies: [{ domain: "acme.com", signals: [{ signal_key: "running_ads", value: { present: true }, observed_at: "2026-12-01T00:00:00.000Z" }] }] }),
        });
        vi.stubGlobal("fetch", fetchMock);
        db.campaign.findFirst.mockResolvedValue({ icp: { criteria: { buyerTitles: ["Head of Growth"], budgetOwners: ["CMO"] } } });

        const result = await refreshWebsiteSignals("team-a", { campaignId: "c1" });

        expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({ domains: ["acme.com", "other.com"], collect: true, target_roles: ["Head of Growth", "CMO"] });
        expect(db.lead.update).toHaveBeenCalledTimes(1);
        expect(db.lead.update.mock.calls[0]![0].data.enrichedData).toEqual({
            hunter: { score: 1 },
            websiteSignals: { domain: "acme.com", checkedAt: "2026-12-01T00:00:00.000Z", values: { running_ads: { present: true, evidenceUrl: null } } },
        });
        expect(rescore).toHaveBeenCalledWith("team-a", "icp-1", ["l1"]);
        expect(result).toEqual({ companies: 2, companiesChecked: 1, companiesUnreadable: 0, companiesLeft: 0, leadsUpdated: 1 });
    });

    it("marks sites NetJana could not read as checked and counts the ones it skipped as left", async () => {
        db.lead.findMany.mockResolvedValue([{ id: "l2", domain: "down.com", enrichedData: null, campaign: null }]);
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ companies: [{ domain: "down.com", signals: [] }], failed: [{ domain: "down.com", reason: "Homepage returned HTTP 500" }], skipped: 12 }),
        }));
        const result = await refreshWebsiteSignals("team-a", { leadIds: ["l2"] });
        expect(db.lead.update.mock.calls[0]![0].data.enrichedData.websiteSignals).toMatchObject({ domain: "down.com", values: {}, unreadable: "Homepage returned HTTP 500" });
        expect(result).toMatchObject({ companiesChecked: 0, companiesUnreadable: 1, companiesLeft: 12 });
    });

    it("refuses a team NetJana is not connected for", async () => {
        await expect(refreshWebsiteSignals("team-b", { campaignId: "c1" })).rejects.toThrow("not connected");
    });
});
