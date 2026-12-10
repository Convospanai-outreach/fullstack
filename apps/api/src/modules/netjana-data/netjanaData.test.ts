import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
    lead: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), count: vi.fn() },
    suppressionEntry: { findMany: vi.fn() },
    campaign: { findFirst: vi.fn(), update: vi.fn() },
    leadDataSource: { create: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ prisma: db }));

import { criteriaToFilter, importNetjanaContacts, netjanaConfigFor, searchFromIcp, toLeadFields } from "./netjanaData";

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
        await importNetjanaContacts("team-a", [person], "c1");
        expect(db.campaign.update).toHaveBeenCalledWith({ where: { id: "c1" }, data: { targetCount: 4 } });
    });

    it("refuses another team's campaign", async () => {
        db.campaign.findFirst.mockResolvedValue(null);
        await expect(importNetjanaContacts("team-a", [person], "theirs")).rejects.toThrow("Campaign not found");
    });
});
