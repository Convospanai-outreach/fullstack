import { describe, expect, it } from "vitest";
import { EMPTY_WHY_THEY_BUY, whyTheyBuyCriteria, whyTheyBuyForm } from "@/modules/icp-builder/whyTheyBuy";
import { readIcpProfile } from "@/lib/icpScoring";
import { fitSummary } from "@/components/leads/IcpFitBreakdown";

describe("why-they-buy form", () => {
    it("saves what the scorer reads back", () => {
        const criteria = whyTheyBuyCriteria({
            ...EMPTY_WHY_THEY_BUY,
            revenueMin: "1,000,000",
            techMin: "3",
            budgetOwners: "CFO; VP Marketing",
            decisionProcess: "committee",
            dealValue: "$12,000",
        });
        expect(readIcpProfile(criteria)).toMatchObject({
            revenue: { min: 1_000_000 },
            techMaturity: { min: 3 },
            budgetOwners: ["CFO", "VP Marketing"],
            decisionProcess: "committee",
            dealValue: 12000,
            challengeSignals: EMPTY_WHY_THEY_BUY.challengeSignals,
            triggerSignals: EMPTY_WHY_THEY_BUY.triggerSignals,
        });
    });

    it("clears a field emptied in an edit", () => {
        const saved = { industry: "SaaS", revenue: { min: 5 }, dealValue: 100, decisionProcess: "single" };
        const edited = { ...whyTheyBuyForm(saved), revenueMin: "", dealValue: "", decisionProcess: "" as const };
        const next = { ...saved, ...whyTheyBuyCriteria(edited) };
        const p = readIcpProfile(next);
        expect(p.revenue).toBeUndefined();
        expect(p.dealValue).toBeUndefined();
        expect(p.decisionProcess).toBeUndefined();
        expect(p.industries).toEqual(["SaaS"]);
    });

    it("does not save a field holding only a currency sign or comma as zero", () => {
        const c = whyTheyBuyCriteria({ ...EMPTY_WHY_THEY_BUY, revenueMin: "$", revenueMax: " , ", dealValue: "$" });
        expect(c["revenue"]).toBeNull();
        expect(c["dealValue"]).toBeNull();
    });

    it("opens an older ICP with no signals picked, not the defaults", () => {
        expect(whyTheyBuyForm({ industry: "SaaS" }).challengeSignals).toEqual([]);
    });
});

describe("fitSummary", () => {
    it("says how much could be checked", () => {
        expect(fitSummary({ fit: 60, known: 3, specified: 5 })).toBe("Fit 60% · 3 of 5 checked");
        expect(fitSummary({ fit: null, known: 0, specified: 4 })).toBe("Fit unknown · 0 of 4 checked");
        expect(fitSummary({ fit: null, known: 0, specified: 0 })).toBe("No fit criteria");
    });
});
