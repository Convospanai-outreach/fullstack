import { describe, it, expect } from "vitest";
import { currentWebsiteSignals, readIcpProfile } from "../../../../../../packages/db/icpFit";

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
