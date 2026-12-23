import { describe, expect, it } from "vitest";
import { industryFit } from "../../../../../../packages/db/industries";

describe("industryFit", () => {
    // CSV files and LinkedIn write one industry in many ways.
    it.each([
        ["Information Technology", "IT Services"],
        ["IT", "Information Technology & Services"],
        ["IT", "SaaS"],
        ["Software", "SaaS"],
        ["Healthcare", "Hospitals"],
        ["Healthcare", "Hospital & Health Care"],
        ["Hospital & Health Care", "Healthcare"],
        ["Financial Services", "Banking"],
        ["Financial Services", "BFSI"],
        ["Pharma", "Pharmaceuticals"],
        ["Telecom", "Telecommunications"],
        ["Real Estate", "Property Development"],
        ["Logistics", "Transportation/Trucking"],
        ["Manufacturing", "Industrial Machinery Manufacturing"],
        ["Global Capability Centres", "Global Capability Centres"],
    ])("%s is matched by %s", (wanted, said) => expect(industryFit([wanted], said)).toBe("match"));

    it.each([
        ["SaaS", "Restaurants"],
        ["Healthcare", "Retail"],
        ["Manufacturing", "Banking"],
        ["Banking", "Hospitality"],
    ])("%s is not %s", (wanted, said) => expect(industryFit([wanted], said)).toBe("miss"));

    it.each([
        ["Global Capability Centres", "IT Services"],
        ["Manufacturing", "Glassblowing"],
        // Broader than what was asked for: it may be a bank, or not.
        ["Banking", "Financial Services"],
        ["Hospitals", "Healthcare"],
        // Neighbours: a person or Jev decides.
        ["Banking", "Insurance"],
    ])("%s or not cannot be told from %s", (wanted, said) => expect(industryFit([wanted], said)).toBe("unknown"));

    it("takes the best of several wanted industries", () => {
        expect(industryFit(["Retail", "Pharma"], "Pharmaceuticals")).toBe("match");
        expect(industryFit(["Retail", "Global Capability Centres"], "IT Services")).toBe("unknown");
    });
});
