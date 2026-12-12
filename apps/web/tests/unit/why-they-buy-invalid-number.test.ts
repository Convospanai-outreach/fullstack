import { describe, expect, it } from "vitest";
import { EMPTY_WHY_THEY_BUY, whyTheyBuyCriteria, whyTheyBuyError, whyTheyBuyForm } from "@/modules/icp-builder/whyTheyBuy";

// Text that is not a number was read as blank, so saving cleared the stored value without a word.
const fields = ["revenueMin", "revenueMax", "techMin", "techMax", "dealValue"] as const;

describe("whyTheyBuyError on unreadable numbers", () => {
    it.each(["abc", "$", "-5"])("stops the save for %s in every number field", (text) => {
        for (const field of fields) {
            expect(whyTheyBuyError({ ...EMPTY_WHY_THEY_BUY, [field]: text }), field).toContain("number");
        }
    });

    it("still lets blank fields clear the saved value and accepts written amounts", () => {
        expect(whyTheyBuyError({ ...EMPTY_WHY_THEY_BUY, revenueMin: "  " })).toBeNull();
        expect(whyTheyBuyError({ ...EMPTY_WHY_THEY_BUY, revenueMin: "$1,000", dealValue: "0" })).toBeNull();
        expect(whyTheyBuyCriteria(EMPTY_WHY_THEY_BUY)).toMatchObject({ revenue: null, techMaturity: null, dealValue: null });
    });

    it("stops mistyped separators and accepts Indian grouping", () => {
        expect(whyTheyBuyError({ ...EMPTY_WHY_THEY_BUY, revenueMin: "$12,00" })).toContain("number");
        expect(whyTheyBuyError({ ...EMPTY_WHY_THEY_BUY, revenueMin: "1,200,000", revenueMax: "5,00,00,000", techMin: "2.5" })).toBeNull();
    });

    it("stops a number too large to keep, and reloads any saved number in a form it accepts", () => {
        expect(whyTheyBuyError({ ...EMPTY_WHY_THEY_BUY, dealValue: "9".repeat(400) })).toContain("number");
        expect(whyTheyBuyError(whyTheyBuyForm({ revenue: { min: 1e21 }, dealValue: 5e-7 }))).toBeNull();
        expect(whyTheyBuyForm({ dealValue: 1e-21 }).dealValue).toBe("0.000000000000000000001");
        expect(whyTheyBuyForm({ dealValue: 0.1 }).dealValue).toBe("0.1");
    });
});
