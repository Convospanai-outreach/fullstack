import { describe, expect, it } from "vitest";
import { isDoNotContactStatus } from "../leadOptOut";

describe("isDoNotContactStatus", () => {
    it.each(["DNC", "DO_NOT_CONTACT", "opt_out", "Unsubscribed"])("is true for %s", (status) => {
        expect(isDoNotContactStatus(status)).toBe(true);
    });

    // Email delivery states don't say the person asked not to be contacted.
    it.each(["BOUNCED", "STOPPED", "NEW", "", null, undefined])("is false for %s", (status) => {
        expect(isDoNotContactStatus(status)).toBe(false);
    });
});
