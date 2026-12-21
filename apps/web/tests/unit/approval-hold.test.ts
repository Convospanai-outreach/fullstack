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
});
