import { describe, expect, it } from "vitest";
import { renewalTerms } from "./renewalTerms";

describe("renewalTerms", () => {
    it("tells Indian buyers the payment is one-off and does not renew", () => {
        expect(renewalTerms("IN", "₹5199")).toBe(
            "One payment of ₹5199 plus GST for 1 month. Does not renew automatically. We remind you 3 days before it ends."
        );
    });

    it("matches India however the country code is cased or padded", () => {
        expect(renewalTerms(" in ", "₹5199")).toMatch(/^One payment of ₹5199/);
    });

    it.each(["US", "DE", "GB", "Brazil"])("tells %s buyers plans aren't sold there yet", (country) => {
        expect(renewalTerms(country, "$49")).toBe("Plans can't be bought outside India yet.");
    });

    it("still states the terms while the price is loading", () => {
        expect(renewalTerms("IN", null)).toContain("Does not renew automatically");
    });

});
