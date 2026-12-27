import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockAskAI } = vi.hoisted(() => ({ mockAskAI: vi.fn() }));
vi.mock("@/lib/aiService", () => ({ aiService: { askAI: mockAskAI } }));
vi.mock("@/modules/learning/learningService", () => ({ LearningService: { getMemories: vi.fn().mockResolvedValue([]) } }));
vi.mock("../rubricCritic", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../rubricCritic")>()),
    loadCriticRubric: vi.fn().mockReturnValue(null),
}));

import { buildNodeAPrompt, composeNodeA, type NodeAInput } from "../emailComposer";
import { findUngroundedClaims } from "../groundedClaims";

const input: NodeAInput = {
    prospect_name: "Jane Doe", prospect_title: "VP Sales", prospect_company: "Acme Corp",
    pain_context: "Scaling outbound", outreach_timing: "Just raised", avoid_topics: [],
    hypothesis: "Needs better qualification", signal_type: "funding", extracted_signal: "Announced $20M Series B",
    sender_name: "Alex",
};

describe("first-draft grounding", () => {
    it("names the sender without an address, since the mailbox is picked when the email is sent", () => {
        expect(buildNodeAPrompt(input)).toMatch(/^Sender: Alex$/m);
    });

    it("lists claims that the input does not contain, and keeps the text", () => {
        expect(findUngroundedClaims(input, { subject: "Hi", body: "We lifted reply rates 340% for Globex. See https://fake.example/case." }))
            .toEqual(expect.arrayContaining(["UNGROUNDED_NUMERIC", "UNGROUNDED_ENTITY"]));
        expect(findUngroundedClaims(input, { subject: "Series B", body: "Congrats on the $20M Series B." })).toEqual([]);
    });

    it.each(["B2B teams", "the Q1 plan", "24/7 cover"])("does not take the digits in %s for a claim", (words) => {
        expect(findUngroundedClaims(input, { subject: `On ${words}`, body: `A thought on ${words}.` })).toEqual([]);
        expect(findUngroundedClaims(input, { body: `We lifted ${words} by 340%.` })).toEqual(["UNGROUNDED_NUMERIC"]);
    });

    it("shows the critic what we know, so it can tell an invented fact", async () => {
        mockAskAI.mockReset();
        mockAskAI
            .mockResolvedValueOnce(JSON.stringify({ subject: "Hi Jane", body: "Congrats on the round.", internal_notes: "n" }))
            .mockResolvedValueOnce(JSON.stringify({ status: "PASS", critique: "ok" }));
        await composeNodeA(input, "team_1");
        const asked = JSON.stringify(mockAskAI.mock.calls[1]);
        for (const fact of ["Announced $20M Series B", "Acme Corp", "VP Sales", "Just raised"]) expect(asked).toContain(fact);
    });

    it("marks a critic-approved draft with an invented statistic as ungrounded, without editing it", async () => {
        const body = "We lifted reply rates by 340% for teams like yours.";
        mockAskAI.mockReset();
        mockAskAI
            .mockResolvedValueOnce(JSON.stringify({ subject: "Hi Jane", body, internal_notes: "n" }))
            .mockResolvedValueOnce(JSON.stringify({ status: "PASS", critique: "ok" }));
        const out = await composeNodeA(input, "team_1");
        expect(out.body).toContain("340%");
        expect(out.ungrounded).toContain("UNGROUNDED_NUMERIC");
    });
});
