// What a CSV heading says about the lead's company, read the same way by the import page and both import APIs.
// Pure: no database import.

export type CompanyColumn = "company" | "industry" | "companySize";

const HEADINGS: [CompanyColumn, RegExp][] = [
    ["company", /^(current)?(company|organi[sz]ation|org)(name)?$/],
    ["industry", /^(company)?(industry|sector)$/],
    ["companySize", /^(companysize|(company)?(headcount|employees|employee(count|size|range)|(no|num|number|total)(of)?employees))$/],
];

/** Whole headings only, so "Company Name" is not the person's name and "Employee ID" is not a size. */
export function companyColumn(heading: string): CompanyColumn | undefined {
    const h = heading.toLowerCase().replace(/[^a-z]+/g, "");
    return HEADINGS.find(([, pattern]) => pattern.test(h))?.[0];
}

/** The cells as Lead.enrichedData keys, where leadFactsFrom (icpFit.ts) reads them. Empty cells are left out. */
export function companyDetails(industry?: string, size?: string): { industry?: string; company_size?: string } {
    const [i, s] = [industry?.trim(), size?.trim()];
    return { ...(i ? { industry: i } : {}), ...(s ? { company_size: s } : {}) };
}
