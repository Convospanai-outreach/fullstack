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

    it.each(["US", "DE", "GB", "Brazil"])("tells %s buyers the subscription renews until cancelled", (country) => {
        expect(renewalTerms(country, "$49")).toBe("Billed $49 every month. Renews automatically until you cancel.");
    });

    it("still states the terms while the price is loading", () => {
        expect(renewalTerms("IN", null)).toContain("Does not renew automatically");
        expect(renewalTerms("US", null)).toContain("Renews automatically until you cancel");
    });

    it("does not promise a self-serve cancel button", () => {
        expect(renewalTerms("US", "$49")).not.toMatch(/Billing|any time/);
    });
});
