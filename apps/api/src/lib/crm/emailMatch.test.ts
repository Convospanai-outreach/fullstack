import { describe, expect, it } from "vitest";
import { sameEmail } from "./emailMatch";

describe("sameEmail", () => {
    it("matches an address in any case without treating _ or % as wildcards", () => {
        expect(sameEmail("a_b%c@example.com")).toEqual({ equals: String.raw`a\_b\%c@example.com`, mode: "insensitive" });
    });
});
