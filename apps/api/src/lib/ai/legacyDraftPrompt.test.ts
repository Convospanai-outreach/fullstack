import { describe, expect, it } from "vitest";
import { enforceAIPromptPolicy } from "@/lib/aiInputGuardrails";
import { buildLegacyBatchPrompt, buildLegacyDraftPrompt, campaignGoal } from "./legacyDraftPrompt";

const rest = { icp: null, knowledgeContext: "", personalityGuidance: "" };
const builders = [["live", buildLegacyDraftPrompt], ["batch", buildLegacyBatchPrompt]] as const;

describe("what the campaign is for", () => {
    it("is its name and description, and just the name when there is no description", () => {
        expect(campaignGoal({ name: "Diwali offer", description: "Free site audit for plants" })).toBe("Diwali offer: Free site audit for plants");
        expect(campaignGoal({ name: "Diwali offer", description: null })).toBe("Diwali offer");
    });

    it.each(builders)("is in the %s prompt", (_name, build) => {
        expect(build({ ...rest, lead: { company: "Acme" }, goal: "Diwali offer: Free site audit" })).toContain("Diwali offer: Free site audit");
    });
});

describe("a lead with a very long profile", () => {
    const lead = { id: "lead-1", company: "Acme", enrichedData: { first: "makes pumps", research: 'a "long" page '.repeat(900) }, jobTitle: "COO" };

    it.each(builders)("still gets a %s prompt within the size limit: its profile is cut, the rest stays", (_name, build) => {
        const prompt = build({ ...rest, lead, goal: "Diwali offer" });
        expect(() => enforceAIPromptPolicy(prompt, { surface: "EMAIL" })).not.toThrow();
        for (const kept of ["Acme", "COO", "makes pumps", "Diwali offer", "Return JSON"]) expect(prompt).toContain(kept);
    });
});
