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
