// One reader for ICP criteria. ICPs are saved in three shapes: the ICP builder page stores
// { industry, role, size, geographies }, the agent tools store { industries, buyerTitles,
// companySizes }, and the lead matcher reads { industries, jobTitles, companySize: {min,max} }.
// Pure, no database import, so prompt builders can use it. The key names live in packages/db/icpFit.ts.

import { readIcpProfile, textList } from "../../../../../../packages/db/icpFit";

export { readIcpProfile };

const first = (c: Record<string, unknown>, keys: string[], max: number): string[] => {
    for (const k of keys) {
        const v = textList(c[k], max);
        if (v.length) return v;
    }
    return [];
};

export interface IcpFacts {
    industries: string[];
    roles: string[];
    size?: string;
    geographies: string[];
}

// Rebuilt from the numbers, so nothing else in the saved text reaches a prompt.
function sizeFromText(value: unknown): string | undefined {
    if (typeof value !== "string") return undefined;
    const { employees, employeeBands } = readIcpProfile({ companySize: value });
    const bands = employeeBands ?? (employees ? [employees] : []);
    return bands.map((r) => `${r.min}${r.max === undefined ? "+" : `-${r.max}`} employees`).join(", ") || undefined;
}

export function readIcpCriteria(criteria: unknown): IcpFacts {
    const c = (criteria && typeof criteria === "object" && !Array.isArray(criteria) ? criteria : {}) as Record<string, unknown>;
    const s = c["companySize"] as { min?: unknown; max?: unknown } | undefined;
    const sizeList = first(c, ["size", "companySizes"], 3);
    const size = s && typeof s === "object" && typeof s.min === "number" && typeof s.max === "number" ? `${s.min}-${s.max} employees` : sizeList.length ? sizeList.join(", ") : sizeFromText(c["companySize"]);
    const { industries, roles, geographies } = readIcpProfile(c);
    return { industries, roles: roles.slice(0, 6), ...(size ? { size } : {}), geographies };
}

// What the ICP builder saves for the "Target Markets" box.
export function parseGeographies(text: string): string[] {
    return textList(text, 6);
}
