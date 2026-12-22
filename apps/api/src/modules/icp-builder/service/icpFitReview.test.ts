import { describe, it, expect } from "vitest";
import { currentWebsiteSignals, leadFactsFrom, readIcpProfile, scoreIcpFit } from "../../../../../../packages/db/icpFit";

describe("ICP fit review findings", () => {
    it("drops website signs once the lead no longer has that domain", () => {
        const enrichedData = { websiteSignals: { domain: "example.com", checkedAt: "x", values: {} } };
        expect(currentWebsiteSignals({ domain: null, enrichedData })).toBeUndefined();
        expect(currentWebsiteSignals({ domain: "example.com", enrichedData })).toBeDefined();
    });

    it("reads a size range written with thousands separators", () => {
        expect(readIcpProfile({ companySize: "1,000 - 5,000" }).employees).toEqual({ min: 1000, max: 5000 });
        expect(readIcpProfile({ companySize: "1,000+ employees" }).employees).toEqual({ min: 1000 });
        expect(readIcpProfile({ companySize: "11-50,200-500" }).employees).toEqual({ min: 11, max: 500 });
    });
});

describe("ICP fit review findings: imported columns and place names", () => {
    it("reads company size and revenue from the columns a NetJana import brought", () => {
        const enrichedData = { netjanaData: { details: { "Company Size": "120", annual_revenue: "5,000,000" } } };
        expect(leadFactsFrom({ enrichedData })).toMatchObject({ employees: 120, revenue: 5_000_000 });
    });

    it("keeps an enrichment value ahead of an imported column", () => {
        const enrichedData = { company_size: 40, netjanaData: { details: { company_size: "120" } } };
        expect(leadFactsFrom({ enrichedData }).employees).toBe(40);
    });

    it("keeps a size band from the lead's own data ahead of an exact count in an older column", () => {
        const details = { "Company Size": "12" };
        const facts = leadFactsFrom({ enrichedData: { company_size: "51-200", netjanaData: { details } } });
        expect(facts.employeesRange).toEqual({ min: 51, max: 200 });
        expect(facts.employees).toBeUndefined();
        // An exact count beside the band says more, and a size that cannot be read does not hide the column.
        expect(leadFactsFrom({ enrichedData: { company_size: "51-200", employee_count: 120, netjanaData: { details } } }).employees).toBe(120);
        expect(leadFactsFrom({ enrichedData: { company_size: "n/a", netjanaData: { details } } }).employees).toBe(12);
    });

    const place = (want: string, have: string) =>
        scoreIcpFit(readIcpProfile({ geographies: [want] }), { location: have }).fit;

    it.each([["United States", "Austin, US"], ["US", "Austin, United States"], ["United Kingdom", "Leeds, UK"], ["United Arab Emirates", "Dubai"], ["UK", "Leeds, England"]])(
        "matches %s against %s", (want, have) => expect(place(want, have)).toBe(100),
    );

    it("does not widen a part of a country into the whole", () => {
        expect(place("England", "Glasgow, UK")).toBe(0);
        expect(place("Dubai", "Abu Dhabi, UAE")).toBe(0);
    });
});
