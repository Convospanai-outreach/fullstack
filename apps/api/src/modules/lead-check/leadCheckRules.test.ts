import { describe, expect, it } from "vitest";
import { checkLeadRules, namesTitle, namesValue } from "../../../../../packages/db/leadCheck";

// Role 15, geography 10, industry 15, employees 10, revenue 10 (FIT_DIMENSIONS weights).
const audience = { buyerTitles: ["Facility Head"], geographies: ["India"] };
const right = { jobTitle: "Facility Head", location: "Mumbai, India" };
const check = (criteria: unknown, lead: Parameters<typeof checkLeadRules>[1]) => {
    const { verdict, reason, label } = checkLeadRules(criteria, lead);
    return { verdict, reason, label };
};

describe("checkLeadRules", () => {
    it("passes a lead that matches everything the audience asks for", () => {
        expect(checkLeadRules(audience, right)).toMatchObject({ verdict: "PASS", reason: "fits", score: 100, known: 2, specified: 2 });
    });

    it("is not ready when the audience names no title, whatever the lead looks like", () => {
        expect(check({ description: "Agencies" }, right)).toMatchObject({ verdict: "NOT_READY", reason: "no_role" });
        expect(check({ industries: ["SaaS"], geographies: ["India"] }, {})).toMatchObject({ verdict: "NOT_READY", reason: "no_role" });
    });

    it("rejects a known, wrong title and says which", () => {
        expect(check(audience, { ...right, jobTitle: "Software Engineer" })).toEqual({ verdict: "REJECT", reason: "role_wrong", label: 'Wrong title: "Software Engineer"' });
    });

    it("counts the budget owner as a right person too", () => {
        expect(check({ ...audience, budgetOwners: ["CFO"] }, { ...right, jobTitle: "CFO" }).verdict).not.toBe("REJECT");
    });

    it.each(["CFO", "Facility Head"])("scores the %s in full when the audience names a buyer and a budget owner: one person is one of them", (jobTitle) => {
        expect(checkLeadRules({ ...audience, budgetOwners: ["CFO"] }, { ...right, jobTitle })).toMatchObject({ verdict: "PASS", score: 100, known: 2, specified: 2 });
    });

    it("rejects a known, wrong place", () => {
        expect(check(audience, { ...right, location: "Berlin, Germany" })).toEqual({ verdict: "REJECT", reason: "geography_wrong", label: 'Wrong place: "Berlin, Germany"' });
    });

    it("rejects on a wrong place even when the title is unknown: rule 1 comes before rule 2", () => {
        expect(check(audience, { location: "Berlin, Germany" })).toMatchObject({ verdict: "REJECT", reason: "geography_wrong" });
    });

    it("sends a title without a function to review, named so equal titles group together", () => {
        expect(check(audience, { ...right, jobTitle: "Sr.  Manager" })).toEqual({ verdict: "REVIEW", reason: "role_unclear", label: 'Title has no function: "Sr. Manager"' });
    });

    it("does not say a title has no function when it names one we do not know", () => {
        expect(check(audience, { ...right, jobTitle: "Campus Manager" })).toEqual({ verdict: "REVIEW", reason: "role_unknown", label: 'We do not know this title: "Campus Manager"' });
    });

    // The ICP Builder ticks these signs by itself, and most leads never had their website read.
    it("does not count website signs: they say why a company may buy now, not whether this is the right person", () => {
        const built = { ...audience, challengeSignals: ["no_online_booking", "blog_stale"], triggerSignals: ["running_ads"], techMaturity: { min: 5 } };
        expect(checkLeadRules(built, right)).toMatchObject({ verdict: "PASS", known: 2, specified: 2 });
        const signs = Object.fromEntries(["no_online_booking", "blog_stale", "running_ads"].map((key) => [key, { present: false }]));
        const read = { ...right, domain: "acme.in", enrichedData: { websiteSignals: { domain: "acme.in", checkedAt: "2026-12-01", values: signs } } };
        expect(checkLeadRules(built, read)).toMatchObject({ verdict: "PASS", score: 100 });
    });

    it("rejects on industry only when both industries are known to be different", () => {
        const criteria = { ...audience, industries: ["Healthcare"], mustHaves: ["industry"] };
        const from = (industry: string) => check(criteria, { ...right, enrichedData: { industry } });
        expect(from("Hospitals").verdict).toBe("PASS");
        expect(from("Glassblowing")).toEqual({ verdict: "REVIEW", reason: "industry_unclear", label: 'Cannot tell from the industry: "Glassblowing"' });
    });

    it("sends the right department one level lower to review with its own reason", () => {
        expect(check(audience, { ...right, jobTitle: "Facility Manager" })).toEqual({ verdict: "REVIEW", reason: "role_close", label: 'Close to the title you want: "Facility Manager"' });
    });

    it("sends a missing title or place to review", () => {
        expect(check(audience, { location: "Mumbai, India" })).toEqual({ verdict: "REVIEW", reason: "role_missing", label: "No job title" });
        expect(check(audience, { jobTitle: "Facility Head" })).toEqual({ verdict: "REVIEW", reason: "geography_missing", label: "No location" });
    });

    it("does not ask for a must-have the audience does not name", () => {
        expect(check({ buyerTitles: ["Facility Head"] }, { jobTitle: "Facility Head" }).verdict).toBe("PASS");
    });

    it("uses the must-haves ticked on the audience instead of role and place", () => {
        const criteria = { ...audience, industries: ["Healthcare"], mustHaves: ["industry"] };
        const lead = { ...right, enrichedData: { industry: "Retail" } };
        expect(check(criteria, lead)).toEqual({ verdict: "REJECT", reason: "industry_wrong", label: 'Wrong industry: "Retail"' });
        expect(check(criteria, right)).toEqual({ verdict: "REVIEW", reason: "industry_missing", label: "No industry" });
        // Place is no longer a must-have, so a wrong one only costs points: 30 of 40.
        expect(checkLeadRules(criteria, { ...right, location: "Berlin, Germany", enrichedData: { industry: "Healthcare" } })).toMatchObject({ verdict: "PASS", score: 75 });
    });

    it("treats an empty must-have list as none, and ignores names it does not know", () => {
        const wrongPlace = { ...right, location: "Berlin, Germany" };
        expect(check({ ...audience, mustHaves: [] }, wrongPlace)).toMatchObject({ verdict: "REVIEW", reason: "score_middle" });
        expect(check({ ...audience, mustHaves: ["shoe size", "geography"] }, wrongPlace)).toMatchObject({ verdict: "REJECT", reason: "geography_wrong" });
    });

    it("checks company size as a must-have", () => {
        const criteria = { ...audience, companySizes: ["51-200"], mustHaves: ["employees"] };
        expect(check(criteria, { ...right, enrichedData: { employee_count: 12 } })).toEqual({ verdict: "REJECT", reason: "employees_wrong", label: "Wrong company size" });
        expect(check(criteria, right)).toEqual({ verdict: "REVIEW", reason: "employees_missing", label: "No company size" });
        // A band that is only partly inside is known, just not enough to decide.
        expect(check(criteria, { ...right, enrichedData: { company_size: "101-500" } })).toEqual({ verdict: "REVIEW", reason: "employees_unclear", label: 'Cannot tell from the company size: "101-500"' });
        expect(check(criteria, { ...right, enrichedData: { company_size: "101+" } })).toMatchObject({ reason: "employees_unclear", label: 'Cannot tell from the company size: "101+"' });
    });

    it("sends a lead with under 60% of the criteria known to review, before looking at the score", () => {
        const four = { ...audience, industries: ["Healthcare"], companySizes: ["51-200"] };
        expect(checkLeadRules(four, right)).toMatchObject({ verdict: "REVIEW", reason: "too_little_known", known: 2, specified: 4, score: 100 });
        // Exactly 60% (3 of 5) is enough.
        const five = { ...four, revenue: { min: 1_000_000 } };
        expect(checkLeadRules(five, { ...right, enrichedData: { industry: "Healthcare" } })).toMatchObject({ verdict: "PASS", known: 3, specified: 5 });
    });

    it("uses 40 and 70 as the score limits, both inclusive upwards", () => {
        const all = { ...audience, industries: ["Healthcare"], companySizes: ["51-200"], mustHaves: [] };
        const lead = (jobTitle: string, location: string, industry: string, employee_count: number) => checkLeadRules(all, { jobTitle, location, enrichedData: { industry, employee_count } });
        // Of 50: geography 10 + employees 10 = 40.
        expect(lead("Software Engineer", "Mumbai, India", "Retail", 100)).toMatchObject({ verdict: "REVIEW", reason: "score_middle", score: 40 });
        // geography only = 20.
        expect(lead("Software Engineer", "Mumbai, India", "Retail", 5)).toMatchObject({ verdict: "REJECT", reason: "score_low", score: 20 });
        // role + industry = 60; plus geography = 80.
        expect(lead("Facility Head", "Berlin, Germany", "Healthcare", 5)).toMatchObject({ verdict: "REVIEW", reason: "score_middle", score: 60 });
        expect(lead("Facility Head", "Mumbai, India", "Healthcare", 5)).toMatchObject({ verdict: "PASS", reason: "fits", score: 80 });
    });

    it("clips a very long title in the label and never throws on odd criteria", () => {
        expect(check(audience, { ...right, jobTitle: `Software Engineer ${"x".repeat(500)}` }).label.length).toBeLessThan(120);
        for (const odd of [null, undefined, "text", 4, [], { buyerTitles: 5, mustHaves: "role" }]) expect(checkLeadRules(odd, right).verdict).toBe("NOT_READY");
    });
});

describe("namesValue", () => {
    it("is true for a label that quotes the title or place, so a decision on it can stand for later leads", () => {
        expect(namesValue(check(audience, { ...right, jobTitle: "Sr. Manager" }).label)).toBe(true);
        expect(namesValue('Jev: this title has no say in buying: "Intern"')).toBe(true);
    });

    it("is false for a title that is cut off, because another long title can start the same way", () => {
        const [one, two] = ["Pune", "Delhi"].map((city) => check(audience, { ...right, jobTitle: `Software Engineer ${"x".repeat(80)} ${city}` }).label);
        expect(one).toBe(two);
        expect(namesValue(one!)).toBe(false);
    });

    it("is false for a label that covers all kinds of leads", () => {
        for (const label of ["Too little known about the lead", "No job title", "Fit score 40 to 69", "Wrong company size", "Jev: may be a seller, supplier or competitor", ""]) expect(namesValue(label)).toBe(false);
    });
});

describe("namesTitle", () => {
    it("says whether the audience names a job title, the buyer's or the budget owner's", () => {
        expect(namesTitle(audience)).toBe(true);
        expect(namesTitle({ budgetOwners: ["CFO"] })).toBe(true);
        for (const criteria of [{ industries: ["SaaS"] }, { buyerTitles: [] }, {}, null, undefined]) expect(namesTitle(criteria)).toBe(false);
    });
});
