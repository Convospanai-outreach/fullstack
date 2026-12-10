import { describe, expect, it } from "vitest";
import {
    dealRole,
    icpFitWrite,
    leadFactsFrom,
    leadFitView,
    parseSizeBands,
    priorityScore,
    readIcpProfile,
    scoreIcpFit,
    scoreLeadAgainstCriteria,
    valuePotential,
} from "./icpFit";

const vpSales = { jobTitle: "VP Sales", location: "Austin, Texas, United States" };

describe("readIcpProfile", () => {
    it("reads the ICP builder page's shape", () => {
        const p = readIcpProfile({ industry: "SaaS", role: "VP Sales", size: "50-200", painPoints: "manual reporting", geographies: ["US"] });
        expect(p).toMatchObject({ industries: ["SaaS"], roles: ["VP Sales"], employees: { min: 50, max: 200 }, geographies: ["US"], challenge: "manual reporting" });
    });

    it("reads the agent tools' shape, joining size bands into one range", () => {
        const p = readIcpProfile({ industries: ["SaaS"], buyerTitles: ["VP Sales"], companySizes: ["11-50", "51-200"] });
        expect(p.employees).toEqual({ min: 11, max: 200 });
        expect(p.roles).toEqual(["VP Sales"]);
    });

    it("reads the matcher shape and the new fields, dropping unknown signals and processes", () => {
        const p = readIcpProfile({
            industries: ["SaaS"],
            jobTitles: ["Head of Growth"],
            companySize: { min: 10, max: 50 },
            revenue: { min: "1,000,000" },
            challengeSignals: ["no_online_booking", "not_a_signal"],
            triggerSignals: ["hiring_open_roles"],
            techMaturity: { min: 3 },
            budgetOwners: "CFO; CEO",
            decisionProcess: "whoever",
            dealValue: "12000",
        });
        expect(p).toMatchObject({
            employees: { min: 10, max: 50 },
            revenue: { min: 1_000_000 },
            challengeSignals: ["no_online_booking"],
            triggerSignals: ["hiring_open_roles"],
            techMaturity: { min: 3 },
            budgetOwners: ["CFO", "CEO"],
            dealValue: 12000,
        });
        expect(p.decisionProcess).toBeUndefined();
    });

    it("leaves an open-ended band without a maximum", () => {
        expect(parseSizeBands(["1000+"])).toEqual({ min: 1000 });
        expect(parseSizeBands(["Enterprise"])).toBeUndefined();
    });
});

describe("scoreIcpFit", () => {
    it("gives no score when the ICP only has a description", () => {
        expect(scoreLeadAgainstCriteria({ description: "Agencies" }, vpSales)).toEqual({ fit: null, specified: 0, known: 0, parts: [] });
    });

    it("counts a part the lead has no data on as unknown, not as a match or a miss", () => {
        const r = scoreLeadAgainstCriteria({ industries: ["SaaS"], jobTitles: ["VP Sales"], companySize: { min: 50, max: 200 } }, vpSales);
        expect(r.parts).toEqual([
            { dimension: "industry", status: "unknown" },
            { dimension: "employees", status: "unknown" },
            { dimension: "role", status: "match" },
        ]);
        expect(r).toMatchObject({ fit: 100, specified: 3, known: 1 });
    });

    it("weights the parts it could check", () => {
        // industry (15) matches, size (10) misses: 15 / 25.
        const r = scoreLeadAgainstCriteria(
            { industries: ["software"], companySize: { min: 50, max: 200 } },
            { enrichedData: { netjanaData: { industry: "Computer Software" }, company_size: 12 } },
        );
        expect(r.fit).toBe(60);
    });

    it("matches places by a whole word or a common spelling", () => {
        const icp = readIcpProfile({ geographies: ["US", "UK"] });
        expect(scoreIcpFit(icp, { location: "Austin, Texas, United States" }).fit).toBe(100);
        expect(scoreIcpFit(icp, { location: "Mumbai, India" }).fit).toBe(0);
        expect(scoreIcpFit(icp, { location: "Russia" }).fit).toBe(0); // "us" inside a word is not the US
    });

    it("reads website signals: any present matches, all checked and absent misses, otherwise unknown", () => {
        const icp = readIcpProfile({ challengeSignals: ["no_online_booking", "blog_stale"], triggerSignals: ["hiring_open_roles"], techMaturity: { min: 3, max: 10 } });
        const has = scoreIcpFit(icp, { signals: { no_online_booking: { present: true }, hiring_open_roles: { present: false }, tech_stack: { present: true, number: 5 } } });
        expect(has.parts).toEqual([
            { dimension: "challenge", status: "match" },
            { dimension: "trigger", status: "miss" },
            { dimension: "techMaturity", status: "match" },
        ]);
        const half = scoreIcpFit(icp, { signals: { no_online_booking: { present: false } } });
        expect(half.parts.map((p) => p.status)).toEqual(["unknown", "unknown", "unknown"]);
        expect(half.fit).toBeNull();
        const none = scoreIcpFit(icp, { signals: { no_online_booking: { present: false }, blog_stale: { present: false } } });
        expect(none.parts[0]).toEqual({ dimension: "challenge", status: "miss" });
    });

    it("checks the budget owner apart from the buyer role", () => {
        const icp = readIcpProfile({ jobTitles: ["Marketing"], budgetOwners: ["CMO", "VP Marketing"] });
        const manager = scoreIcpFit(icp, { jobTitle: "Marketing Manager" });
        expect(manager.parts).toEqual([
            { dimension: "role", status: "match" },
            { dimension: "budgetOwner", status: "miss" },
        ]);
        expect(dealRole(icp, { jobTitle: "Marketing Manager" })).toBe("buyer");
        expect(dealRole(icp, { jobTitle: "VP Marketing" })).toBe("budget_owner");
        expect(dealRole(icp, { jobTitle: "Engineer" })).toBe("other");
        expect(dealRole(icp, {})).toBeNull();
    });

    it("uses NetJana seniority when there is no title", () => {
        const icp = readIcpProfile({ budgetOwners: ["Director"] });
        const facts = leadFactsFrom({ enrichedData: { netjanaData: { seniority: "Director" } } });
        expect(scoreIcpFit(icp, facts).fit).toBe(100);
    });
});

describe("ranking and value", () => {
    it("keeps half the fit with no intent and all of it at full intent", () => {
        expect(priorityScore(80, 0)).toBe(40);
        expect(priorityScore(80, 1)).toBe(80);
        expect(priorityScore(80, undefined)).toBe(40);
        expect(priorityScore(null, 1)).toBeNull();
    });

    it("ranks a fit checked on most parts above a perfect fit checked on one", () => {
        const thin = priorityScore(100, 0.5, { known: 1, specified: 6 })!;
        const solid = priorityScore(90, 0.5, { known: 5, specified: 6 })!;
        expect(solid).toBeGreaterThan(thin);
        expect(priorityScore(80, 1, { known: 4, specified: 4 })).toBe(80);
    });

    it("builds the lead page's view: breakdown, deal role, value and priority", () => {
        const view = leadFitView(
            { name: "Agencies", criteria: { jobTitles: ["Marketing"], budgetOwners: ["CMO"], dealValue: 10000, decisionProcess: "committee", painPoints: "slow reporting" } },
            { jobTitle: "CMO, Marketing", intentScore: 1, enrichedData: { websiteSignals: { domain: "a.com", checkedAt: "2026-12-01T00:00:00.000Z", values: {} } } },
        );
        expect(view).toMatchObject({
            icpName: "Agencies",
            fit: 100,
            known: 2,
            specified: 2,
            dealRole: "budget_owner",
            valuePotential: 10000,
            priority: 100,
            challenge: "slow reporting",
            decisionProcess: "committee",
            websiteSignalsCheckedAt: "2026-12-01T00:00:00.000Z",
        });
        expect(leadFitView(null, {})).toBeNull();
    });

    it("weights the ICP's deal value by fit", () => {
        const icp = readIcpProfile({ dealValue: 10000 });
        expect(valuePotential(icp, 60)).toBe(6000);
        expect(valuePotential(icp, null)).toBeNull();
        expect(valuePotential(readIcpProfile({}), 60)).toBeNull();
    });
});

describe("icpFitWrite", () => {
    it("stores the score and breakdown and keeps the other enrichment", () => {
        const out = icpFitWrite("icp-1", { jobTitles: ["VP Sales"] }, { ...vpSales, enrichedData: { hunter: { score: 90 } } }, new Date("2026-12-10T00:00:00Z"));
        expect(out.icpFitScore).toBe(100);
        expect(out.enrichedData).toEqual({
            hunter: { score: 90 },
            icpFit: { fit: 100, specified: 1, known: 1, parts: [{ dimension: "role", status: "match" }], icpId: "icp-1", scoredAt: "2026-12-10T00:00:00.000Z" },
        });
    });
});
