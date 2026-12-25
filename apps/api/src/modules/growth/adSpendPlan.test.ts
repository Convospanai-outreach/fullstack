import { describe, expect, it } from "vitest";
import { planSpend, type SavedSpend } from "./adSpendPlan";
import { clashes, type Spend } from "./adSpendRules";

const spend = (over: Partial<Spend> = {}): Spend =>
    ({ channel: "meta_ads", campaignName: "Diwali", startDate: "2026-12-01", endDate: "2026-12-31", amount: 500, currency: "INR", ...over });
const row = (number: number, over: Partial<Spend> = {}) => ({ row: number, spend: spend(over) });
const saved = (id: string, over: Partial<Spend> = {}): SavedSpend => ({ id, ...spend(over) });
const JANUARY = { startDate: "2027-01-01", endDate: "2027-01-31" };
const HALF = { startDate: "2026-12-15", endDate: "2027-01-15" };

describe("planSpend", () => {
    it("adds what is new, leaves the same amount alone and shows the old amount of a changed one", () => {
        const plan = planSpend([row(2), row(3, { campaignName: "New year" }), row(4, JANUARY)], [saved("a", { campaignName: "DIWALI" }), saved("b", { campaignName: "new year", amount: 300 })]);
        expect(plan.refused).toEqual([]);
        expect(plan.lines).toEqual([
            { rows: [2], spend: spend(), outcome: "unchanged", savedId: "a", previousAmount: 500 },
            { rows: [3], spend: spend({ campaignName: "New year" }), outcome: "replace", savedId: "b", previousAmount: 300 },
            { rows: [4], spend: spend(JANUARY), outcome: "add" },
        ]);
    });

    it("adds rows of one file with the same key together, and names them", () => {
        const plan = planSpend([row(2), row(3, { campaignName: "diwali ", amount: 250 })], [saved("a", { amount: 750 })]);
        expect(plan.lines).toEqual([{ rows: [2, 3], spend: spend({ amount: 750 }), outcome: "unchanged", savedId: "a", previousAmount: 750 }]);
    });

    it("refuses rows whose sum does not fit", () => {
        const plan = planSpend([row(2, { amount: 2_147_483_647 }), row(3, { amount: 1 })], []);
        expect(plan.lines).toEqual([]);
        expect(plan.refused.map(({ row }) => row)).toEqual([2, 3]);
        expect(plan.refused[0]!.reason).toBe("Rows 2 and 3 are the same entry. Added together, the amount is too large.");
    });

    it("refuses a row that overlaps saved spend, and names it", () => {
        const plan = planSpend([row(2, HALF), row(3, { campaignName: "" }), row(4, { ...HALF, campaignName: "Other" })], [saved("a")]);
        expect(plan.refused).toEqual([
            { row: 2, reason: "Overlaps spend already saved: Diwali, 1 Dec 2026 to 31 Dec 2026. The same money would count twice." },
            { row: 3, reason: "Overlaps spend already saved: Diwali, 1 Dec 2026 to 31 Dec 2026. The same money would count twice." },
        ]);
        expect(plan.lines.map(({ rows }) => rows)).toEqual([[4]]);
        expect(planSpend([row(2)], [saved("a", { campaignName: "", ...HALF })]).refused).toEqual([
            { row: 2, reason: "Overlaps spend already saved: no campaign name, 15 Dec 2026 to 15 Jan 2027. The same money would count twice." },
        ]);
    });

    it("refuses both rows of one file that overlap, whatever their order", () => {
        const [total, part] = [spend({ campaignName: "", startDate: "2026-12-05", endDate: "2026-12-05" }), spend()];
        for (const rows of [[total, part], [part, total]]) {
            const plan = planSpend(rows.map((spend, i) => ({ row: i + 2, spend })), []);
            expect(plan.lines).toEqual([]);
            expect(plan.refused.map(({ row }) => row)).toEqual([2, 3]);
            expect(plan.refused[0]!.reason).toMatch(/^Overlaps row 3 \(.+\)\. The same money would count twice\.$/);
        }
        expect(planSpend([row(2), row(3, { campaignName: "", startDate: "2026-12-05", endDate: "2026-12-05" })], []).refused[0]!.reason)
            .toBe("Overlaps row 3 (no campaign name, 5 Dec 2026). The same money would count twice.");
    });

    it("does not hold a row back for one that is refused anyway", () => {
        // Row 2 clashes with what is saved, so only row 3 is left for its dates.
        const plan = planSpend([row(2, HALF), row(3, { startDate: "2027-01-10", endDate: "2027-01-20" })], [saved("a")]);
        expect(plan.refused.map(({ row }) => row)).toEqual([2]);
        expect(plan.lines.map(({ rows }) => rows)).toEqual([[3]]);
    });

    it("passes on the rows that could not be read, in row order", () => {
        const plan = planSpend([row(2, HALF), { row: 3, reason: "There is no amount." }, row(4)], []);
        expect(plan.refused.map(({ row }) => row)).toEqual([2, 3, 4]);
        expect(plan.refused[1]).toEqual({ row: 3, reason: "There is no amount." });
    });

    it("refuses exactly the rows that clash with another, however the dates fall", () => {
        let seed = 7;
        const pick = (n: number) => (seed = (seed * 48_271) % 2_147_483_647) % n;
        const day = (i: number) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
        for (let round = 0; round < 200; round++) {
            const rows = Array.from({ length: 12 }, (_, i) => {
                const start = pick(60);
                return row(i + 2, { campaignName: ["", "A", "a ", "B"][pick(4)]!, startDate: day(start), endDate: day(start + pick(round % 2 ? 4 : 25)) });
            });
            const clashing = rows.filter((a) => rows.some((b) => clashes(a.spend, b.spend))).map(({ row }) => row);
            expect(planSpend(rows, []).refused.map(({ row }) => row)).toEqual(clashing);
        }
    });

    it("plans a full file quickly", () => {
        const day = (i: number) => new Date(Date.UTC(2010, 0, 1 + i)).toISOString().slice(0, 10);
        const rows = Array.from({ length: 5_000 }, (_, i) => row(i + 2, { campaignName: "", startDate: day(i), endDate: day(i) }));
        const started = performance.now();
        expect(planSpend(rows, rows.map(({ spend }, i) => ({ id: String(i), ...spend }))).lines).toHaveLength(5_000);
        expect(planSpend(rows, []).lines).toHaveLength(5_000);
        expect(performance.now() - started).toBeLessThan(5_000);
    });
});
