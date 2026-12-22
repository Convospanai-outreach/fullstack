import { describe, expect, it } from "vitest";
import { isFlaggedHold } from "../../src/lib/approvalHold";

describe("isFlaggedHold", () => {
    it("flags drafts held because a check found a problem", () => {
        expect(isFlaggedHold("Held before sending: the draft could not be checked.")).toBe(true);
        expect(isFlaggedHold("AI-written email states a number, link or address that is not in the lead or campaign data. Check it before sending.")).toBe(true);
    });
    it("does not flag ordinary review holds", () => {
        expect(isFlaggedHold("AI-written email message waiting for review")).toBe(false);
        expect(isFlaggedHold(undefined)).toBe(false);
        expect(isFlaggedHold("")).toBe(false);
    });
    it("trusts the flag the API stored with the draft, whatever the reason text says", () => {
        expect(isFlaggedHold("Reworded reason", { flagged: true })).toBe(true);
        expect(isFlaggedHold("Held before sending: x", { flagged: false })).toBe(true);
        expect(isFlaggedHold("AI-written email message waiting for review", { flagged: false })).toBe(false);
        expect(isFlaggedHold("AI-written email message waiting for review", null)).toBe(false);
    });
});
