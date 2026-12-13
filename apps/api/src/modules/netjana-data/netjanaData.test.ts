import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
    lead: { findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), count: vi.fn() },
    suppressionEntry: { findMany: vi.fn() },
    campaign: { findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn() },
    leadDataSource: { create: vi.fn() },
    $queryRaw: vi.fn(),
    $transaction: vi.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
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
    db.lead.findMany.mockResolvedValue([]);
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

    it("keeps room for budget owners when buyer titles fill the six search roles", () => {
        const role = searchFromIcp({ buyerTitles: ["A1", "A2", "A3", "A4", "A5", "A6"], budgetOwners: ["CFO"] }).role;
        expect(role.split(", ")).toEqual(["A1", "A2", "A3", "A4", "A5", "CFO"]);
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
        db.lead.findFirst.mockResolvedValue({ id: "lead-1", fullName: "Asha", email: "asha@example.com", company: "Kept", domain: "example.com", jobTitle: "Kept", enrichedData: { netjanaData: { contactId: "1" } } });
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
        db.lead.findMany.mockResolvedValue([{ id: "lead-1", campaign: { icpId: "icp-1" } }]);
        await importNetjanaContacts("team-a", [person], "c1");
        expect(rescore).toHaveBeenCalledWith("team-a", "icp-1", ["lead-1"]);
    });

    it("refuses another team's campaign", async () => {
        db.campaign.findFirst.mockResolvedValue(null);
        await expect(importNetjanaContacts("team-a", [person], "theirs")).rejects.toThrow("Campaign not found");
    });
});

describe("toStoredSignals", () => {
    const now = "2026-12-10T00:00:00.000Z";
    it("keeps yes/no signals, stamps when they were stored, and leaves out companies NetJana skipped", () => {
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
                { domain: "quiet.com", signals: [] },
                { domain: "later.com", signals: [] },
            ],
            skipped_domains: ["later.com"],
        }, now);
        expect([...stored.keys()]).toEqual(["acme.com", "quiet.com"]);
        expect(stored.get("acme.com")).toEqual({
            domain: "acme.com",
            checkedAt: now,
            observedAt: "2026-12-02T00:00:00.000Z",
            values: {
                hiring_open_roles: { present: true, number: 3, evidenceUrl: "https://acme.com/jobs" },
                no_online_booking: { present: false, evidenceUrl: null },
            },
        });
        // Read, nothing to report: checked, so the next round moves on.
        expect(stored.get("quiet.com")).toEqual({ domain: "quiet.com", checkedAt: now, values: {} });
    });

    it("marks a site never read as unreadable but keeps older readings of one that failed this time", () => {
        const stored = toStoredSignals({
            companies: [
                { domain: "down.com", signals: [] },
                { domain: "flaky.com", signals: [{ signal_key: "running_ads", value: { present: true } }] },
            ],
            failed: [{ domain: "down.com", reason: "Homepage returned HTTP 500" }, { domain: "flaky.com", reason: "Timed out" }],
        }, now);
        expect(stored.get("down.com")).toEqual({ domain: "down.com", checkedAt: now, values: {}, unreadable: "Homepage returned HTTP 500" });
        expect(stored.get("flaky.com")?.unreadable).toBeUndefined();
        expect(stored.get("flaky.com")?.values.running_ads?.present).toBe(true);
    });
});

describe("refreshWebsiteSignals", () => {
    const sqlOf = (call: unknown[]) => (call[0] as string[]).join("?");
    let picked: string[];
    let unchecked: number;
    let byDomain: Record<string, { id: string; campaignId: string | null }[]>;

    beforeEach(() => {
        vi.stubEnv("NETJANA_URL", "https://nj.test");
        vi.stubEnv("NETJANA_DATA_API_KEY", "k");
        vi.stubEnv("NETJANA_DATA_TEAM_IDS", "team-a");
        picked = [];
        unchecked = 0;
        byDomain = {};
        db.$queryRaw.mockImplementation((strings: string[], ...values: unknown[]) => {
            const sql = strings.join("?");
            if (sql.includes("COUNT(*)")) return Promise.resolve([{ n: BigInt(unchecked) }]);
            if (sql.includes("UPDATE")) return Promise.resolve(byDomain[values.find((v) => typeof v === "string" && v in byDomain) as string] ?? []);
            return Promise.resolve(picked.map((domain) => ({ domain })));
        });
        db.campaign.findMany.mockResolvedValue([{ id: "c1", icpId: "icp-1" }]);
    });
    afterEach(() => vi.unstubAllGlobals());

    it("asks about the least recently checked companies and writes each answer to every lead there in one merge", async () => {
        picked = ["acme.com", "other.com"];
        byDomain = { "acme.com": [{ id: "l1", campaignId: "c1" }, { id: "l3", campaignId: "c1" }], "other.com": [{ id: "l2", campaignId: null }] };
        const fetchMock = vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({
                companies: [
                    { domain: "acme.com", signals: [{ signal_key: "running_ads", value: { present: true }, observed_at: "2026-12-01T00:00:00.000Z" }] },
                    { domain: "other.com", signals: [] },
                ],
                skipped_domains: [],
            }),
        });
        vi.stubGlobal("fetch", fetchMock);
        db.campaign.findFirst.mockResolvedValue({ icp: { criteria: { buyerTitles: ["Head of Growth"], budgetOwners: ["CMO"] } } });

        const result = await refreshWebsiteSignals("team-a", { campaignId: "c1" });

        expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({ domains: ["acme.com", "other.com"], collect: true, target_roles: ["Head of Growth", "CMO"] });
        const pick = db.$queryRaw.mock.calls.find((c) => sqlOf(c).includes("ORDER BY MIN"))!;
        expect(sqlOf(pick)).toContain("GROUP BY \"domain\"");
        const updates = db.$queryRaw.mock.calls.filter((c) => sqlOf(c).includes("UPDATE"));
        expect(updates).toHaveLength(2);
        expect(sqlOf(updates[0]!)).toMatch(/jsonb_set\(/);
        expect(JSON.parse(updates[0]!.find((v) => typeof v === "string" && v.startsWith("{")) as string)).toMatchObject({
            domain: "acme.com",
            observedAt: "2026-12-01T00:00:00.000Z",
            values: { running_ads: { present: true, evidenceUrl: null } },
        });
        expect(rescore).toHaveBeenCalledWith("team-a", "icp-1", ["l1", "l3"]);
        expect(result).toEqual({ companies: 2, companiesChecked: 2, companiesUnreadable: 0, companiesLeft: 0, leadsUpdated: 3 });
    });

    it("keeps a full batch while a company stays unchecked, and notes a failed re-check", async () => {
        // A company NetJana keeps skipping must not take the place of the ones due a re-check.
        picked = ["acme.com"];
        unchecked = 1;
        byDomain = { "acme.com": [] };
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ failed: [{ domain: "acme.com" }] }) }));
        await refreshWebsiteSignals("team-a", {});
        const pick = db.$queryRaw.mock.calls.find((c) => sqlOf(c).includes("ORDER BY MIN"))!;
        expect(pick.at(-1)).toBe(200);
        expect(sqlOf(db.$queryRaw.mock.calls.find((c) => sqlOf(c).includes("UPDATE"))!)).toContain("'failedAt'");
    });

    it("leaves skipped companies unwritten and reports how many are still unchecked", async () => {
        picked = ["down.com", "later.com"];
        unchecked = 1;
        byDomain = { "down.com": [{ id: "l2", campaignId: null }], "later.com": [{ id: "l4", campaignId: null }] };
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({
                companies: [{ domain: "down.com", signals: [] }, { domain: "later.com", signals: [] }],
                failed: [{ domain: "down.com", reason: "Homepage returned HTTP 500" }],
                skipped_domains: ["later.com"],
            }),
        }));
        const result = await refreshWebsiteSignals("team-a", { leadIds: ["l2", "l4"] });
        const updates = db.$queryRaw.mock.calls.filter((c) => sqlOf(c).includes("UPDATE"));
        expect(updates).toHaveLength(1);
        expect(updates[0]).toContain("down.com");
        expect(result).toEqual({ companies: 2, companiesChecked: 0, companiesUnreadable: 1, companiesLeft: 1, leadsUpdated: 1 });
        expect(rescore).not.toHaveBeenCalled();
    });

    it("refuses a team NetJana is not connected for", async () => {
        await expect(refreshWebsiteSignals("team-b", { campaignId: "c1" })).rejects.toThrow("not connected");
    });
});
