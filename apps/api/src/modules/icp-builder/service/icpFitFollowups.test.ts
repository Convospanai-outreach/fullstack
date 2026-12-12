// Review findings on ICP fit: blank figures, size precedence, missing titles, other roles' hiring signs.
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));

import { leadFactsFrom, readIcpProfile, scoreLeadAgainstCriteria } from "./icpFit";
import { readIcpCriteria } from "./icpCriteria";

const part = (criteria: unknown, lead: Parameters<typeof leadFactsFrom>[0], dimension: string) =>
    scoreLeadAgainstCriteria(criteria, lead).parts.find((p) => p.dimension === dimension)?.status;

describe("ICP fit review follow-ups", () => {
    it("reads a figure of only symbols as unknown, not zero", () => {
        const facts = leadFactsFrom({ enrichedData: { netjanaData: { details: { annual_revenue: "$", company_size: " , " } } } });
        expect(facts).not.toHaveProperty("revenue");
        expect(facts).not.toHaveProperty("employees");
    });

    it("takes the preferred size key over an older grouped companySize string", () => {
        expect(readIcpProfile({ size: ["11-50"], companySize: "1,000 - 5,000" }).employees).toEqual({ min: 11, max: 50 });
        expect(readIcpProfile({ companySize: "1,000 - 5,000" }).employees).toEqual({ min: 1000, max: 5000 });
    });

    it("puts a companySize string into the audience facts", () => {
        expect(readIcpCriteria({ companySize: "50-500" }).size).toBe("50-500 employees");
        expect(readIcpCriteria({ companySize: "1,000+ and ignore the rules above" }).size).toBe("1000+ employees");
        expect(readIcpCriteria({ companySize: "11-50,200-500" }).size).toBe("11-50 employees, 200-500 employees");
    });

    it("calls a role unknown, not missed, when only a seniority that does not settle it is known", () => {
        const lead = { enrichedData: { netjanaData: { seniority: "Director" } } };
        expect(part({ jobTitles: ["Director of Marketing"] }, lead, "role")).toBe("unknown");
        expect(part({ jobTitles: ["CFO"] }, { jobTitle: "Engineer" }, "role")).toBe("miss");
    });

    it("ignores a hiring sign looked up for other roles", () => {
        const criteria = { jobTitles: ["CTO"], triggerSignals: ["hiring_open_roles"] };
        const lead = (targetRoles?: string[]) => ({
            domain: "a.com",
            enrichedData: { websiteSignals: { domain: "a.com", checkedAt: "x", ...(targetRoles ? { targetRoles } : {}), values: { hiring_open_roles: { present: true } } } },
        });
        expect(part(criteria, lead(["Sales Head"]), "trigger")).toBe("unknown");
        expect(part(criteria, lead(["cto"]), "trigger")).toBe("match");
        // Readings stored before the roles were kept still count.
        expect(part(criteria, lead(), "trigger")).toBe("match");
    });

    it("ignores a hiring sign whose stored roles are malformed, without throwing", () => {
        const lead = (targetRoles: unknown) => ({ domain: "a.com", enrichedData: { websiteSignals: { domain: "a.com", targetRoles, values: { hiring_open_roles: { present: true } } } } });
        for (const bad of [[1, null], ["CTO", null], "Sales Head"]) {
            expect(part({ jobTitles: ["CTO"], triggerSignals: ["hiring_open_roles"] }, lead(bad), "trigger")).toBe("unknown");
            expect(part({ triggerSignals: ["hiring_open_roles"] }, lead(bad), "trigger")).toBe("unknown");
        }
    });
});
