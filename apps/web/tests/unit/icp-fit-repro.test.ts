import { describe, expect, it } from "vitest";
import { scoreLeadAgainstCriteria } from "@/lib/icpScoring";

// A restaurant intern at a 2-person company is not a fit for a SaaS / VP Sales / 50-200 ICP,
// whichever of the shapes the ICP was saved in. Before the shared scorer, the ICP builder page's
// shape scored this lead 100 and the agent tools' shape 70.
const wrongLead = { jobTitle: "Intern", location: "Austin, US", enrichedData: { industry: "Restaurants", company_size: 2 } };

describe("ICP fit for a clearly wrong lead", () => {
    it("is low for an ICP saved by the ICP builder page", () => {
        const builder = { industry: "SaaS", role: "VP Sales", size: "50-200", painPoints: "manual reporting", geographies: ["US"] };
        const result = scoreLeadAgainstCriteria(builder, wrongLead);
        expect(result.fit).toBeLessThan(50);
        expect(result.known).toBe(4);
    });

    it("is low for an ICP saved by the agent tools", () => {
        const agent = { industries: ["SaaS"], buyerTitles: ["VP Sales"], companySizes: ["50-200"] };
        expect(scoreLeadAgainstCriteria(agent, wrongLead).fit).toBe(0);
    });

    it("has no score for an ICP that only has a description", () => {
        const playbook = { description: "Founders of small agencies", source: "playbook-wizard" };
        expect(scoreLeadAgainstCriteria(playbook, wrongLead)).toEqual({ fit: null, specified: 0, known: 0, parts: [] });
    });
});
