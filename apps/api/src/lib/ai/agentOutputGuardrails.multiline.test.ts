import { describe, expect, it } from "vitest";
import { enforceAgentOutputGuardrails, enforceMultilineGuardrails } from "./agentOutputGuardrails";

describe("enforceMultilineGuardrails", () => {
    it("keeps line breaks and blank lines between paragraphs", () => {
        const out = enforceMultilineGuardrails("First paragraph.\n\nSecond paragraph.");
        expect(out.text).toBe("First paragraph.\n\nSecond paragraph.");
        expect(out.issues).toEqual([]);
    });

    it("drops a line that is removed entirely instead of substituting the no-evidence sentence", () => {
        const out = enforceMultilineGuardrails("Keep this.\n\nResearch confirms it works.\n\nKeep that.");
        expect(out.text).toBe("Keep this.\n\nKeep that.");
        expect(out.issues.map((issue) => issue.code)).toContain("UNGROUNDED_REFERENCE");
    });

    it("returns empty text, not a substitute sentence, when nothing survives", () => {
        expect(enforceMultilineGuardrails("Research confirms it works.").text).toBe("");
    });

    it("flags a number that is not in the source context and allows one that is", () => {
        const options = { sourceContext: "Raised $20M", strictGrounding: true };
        expect(enforceMultilineGuardrails("Saw the $20M round.", options).text).toBe("Saw the $20M round.");
        expect(enforceMultilineGuardrails("Saw the $30M round.", options).text).toBe("");
    });

    it("leaves everyday always and never alone", () => {
        for (const text of ["Never miss a call.", "We never share your data.", "Always know who to call next."]) {
            expect(enforceMultilineGuardrails(text)).toEqual({ text, issues: [] });
        }
    });

    it("drops a sentence that promises an outcome the team does not promise", () => {
        for (const promise of ["We guarantee 10 meetings.", "Guaranteed results.", "You are 100% sure to win."]) {
            const out = enforceMultilineGuardrails(`${promise} Worth a call?`, { sourceContext: "10 meetings", strictGrounding: true });
            expect(out.text).toBe("Worth a call?");
            // Not a "block": those hold an email for a person, and the sentence is already gone.
            expect(out.issues).toEqual([expect.objectContaining({ code: "ABSOLUTE_CLAIM", severity: "warning" })]);
        }
    });

    it("keeps a guarantee the team gives itself, and an honest no", () => {
        const text = "Money-back guarantee included.";
        expect(enforceMultilineGuardrails(text, { sourceContext: "We offer a money-back guarantee" })).toEqual({ text, issues: [] });
        for (const honest of [
            "We can't guarantee results.", "There is no guarantee.", "We never guarantee a number.", "We do not offer guarantees.",
            "We don't offer any guarantees.", "We cannot make you any guarantees.", "Results cannot be guaranteed.", "We aren't 100% sure it will work.",
        ]) {
            expect(enforceMultilineGuardrails(honest)).toEqual({ text: honest, issues: [] });
        }
    });

    it("does not take an honest no in the context as leave to promise", () => {
        const options = { sourceContext: "We help clinics. We can't guarantee results." };
        expect(enforceMultilineGuardrails("Guaranteed results. Worth a call?", options).text).toBe("Worth a call?");
    });

    it("still finds a promise next to a no", () => {
        for (const text of [
            "We can't guarantee results, but we guarantee attendance.", "We never guarantee results because we guarantee attendance.",
            "No risk and guaranteed results.", "No downtime guaranteed.", "Never miss a call, guaranteed.", "Not only guaranteed results.", "We aren't 100% sure, but 340% more calls came in.",
        ]) expect(enforceMultilineGuardrails(text).text).toBe("");
    });

    const kept = (text: string, sourceContext: string) => enforceMultilineGuardrails(text, { sourceContext }).text === text;

    it.each([
        ["We guarantee 10 meetings, or your money back.", ["We guarantee 10 meetings.", "10 meetings guaranteed.", "10 meetings guaranteed, or your money back."]],
        ["We offer a money-back guarantee.", ["Money-back guarantee included.", "We guarantee your money back.", "We offer setup, support, and a money-back guarantee."]],
        ['{"benefit":"We guarantee setup, training and support."}', ["We guarantee setup, training and support.", "We guarantee setup."]],
        ["We guarantee setup, not results.", ["We guarantee setup."]],
        ["We guarantee no downtime.", ["No downtime guaranteed."]],
    ])("keeps a guarantee in the team's own words: %s", (source, texts) => {
        for (const text of texts) expect([text, kept(text, source)]).toEqual([text, true]);
    });

    it.each([
        ["We guarantee 10 meetings. Better results for clinics.", ["Guaranteed results.", "We guarantee better results for clinics.", "100% guaranteed.", "We guarantee 10 meetings and results."]],
        ["We offer a money-back guarantee.", ["Guaranteed results.", "Money-back guarantee and guaranteed results."]],
        ["We offer setup, support, and a money-back guarantee.", ["We guarantee support.", "We guarantee setup."]],
        ["We guarantee setup.", ["We guarantee setup without downtime.", "We guarantee setup, training and results.", "Results and setup guaranteed.", "No downtime guaranteed."]],
        ["We guarantee setup, not results.", ["We guarantee results."]],
        ["We guarantee setup except results.", ["We guarantee results."]],
        ["We guarantee no downtime.", ["We guarantee downtime."]],
        ["We can't guarantee results, but we guarantee attendance.", ["We guarantee results."]],
        ["We can't guarantee results and we guarantee attendance.", ["We guarantee results."]],
        // Too far from the team's wording to be sure, so it goes.
        ["We guarantee setup and no downtime.", ["No downtime guaranteed."]],
    ])("drops a guarantee the team did not give: %s", (source, texts) => {
        for (const text of texts) expect([text, kept(text, source)]).toEqual([text, false]);
    });

    it("closes the gap a dropped line leaves, and keeps the paragraph breaks", () => {
        const out = enforceMultilineGuardrails("Save time\nResearch confirms it works\nAsk us how\n\nBye");
        expect(out.text).toBe("Save time\nAsk us how\n\nBye");
    });

    it("still tones down certainty", () => {
        expect(enforceMultilineGuardrails("You will definitely see it.").text).toBe("You will likely see it.");
    });

    it("leaves enforceAgentOutputGuardrails behavior unchanged (one line, substitute sentence when empty)", () => {
        expect(enforceAgentOutputGuardrails("One.\n\nTwo.").text).toBe("One. Two.");
        expect(enforceAgentOutputGuardrails("Research confirms it works.").text).toContain("do not have enough grounded evidence");
    });
});
