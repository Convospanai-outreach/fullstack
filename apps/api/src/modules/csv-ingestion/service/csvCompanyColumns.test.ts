import { describe, expect, it } from "vitest";
import { companyColumn, companyDetails } from "../../../../../../packages/db/csvCompanyColumns";
import { leadFactsFrom } from "../../../../../../packages/db/icpFit";

describe("companyColumn", () => {
    it.each([
        ["Company", "company"],
        ["Company Name", "company"],
        ["current_company", "company"],
        ["Organisation", "company"],
        ["Industry", "industry"],
        ["Company Industry", "industry"],
        ["Sector", "industry"],
        ["Company Size", "companySize"],
        ["# Employees", "companySize"],
        ["Employee Count", "companySize"],
        ["Number of Employees", "companySize"],
        ["No. of employees", "companySize"],
        ["Headcount", "companySize"],
        ["company_headcount", "companySize"],
    ])("reads %s as %s", (heading, field) => {
        expect(companyColumn(heading)).toBe(field);
    });

    it.each(["Full Name", "Email", "Capacity", "Employee ID", "Employee Name", "Company URL", "Budget Allocation", "Size", ""])("leaves %s alone", (heading) => {
        expect(companyColumn(heading)).toBeUndefined();
    });
});

describe("companyDetails", () => {
    it.each([
        ["1,200", { employees: 1200 }],
        ["51-200", { employeesRange: { min: 51, max: 200 } }],
        ["10,000+", { employeesRange: { min: 10000 } }],
        ["Enterprise", { employeesRange: { min: 1000 } }],
    ])("is what the audience check reads: size %s", (size, facts) => {
        expect(leadFactsFrom({ enrichedData: companyDetails(" Facility Services ", size) })).toEqual({ industry: "Facility Services", ...facts });
    });

    it("says nothing for empty or missing cells", () => {
        expect(companyDetails(" ", undefined)).toEqual({});
    });
});
