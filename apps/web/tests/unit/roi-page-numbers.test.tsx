// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ROIDashboardPage from "../../src/app/(dashboard)/analytics/roi/page";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const period = (from: string, to: string, dealValue: number, aiCost: number) => ({ from, to, dealValue, aiCost });
const response = (previousValue: number, undatedWins: number, aiCost = { current: 20, previous: 0 }) => ({
    funnel: { totalLeads: 5, totalSent: 10, opportunities: 1, wins: 3, conversionRate: 60 },
    financials: { spend: 200, revenue: 1500, roi: 650, profit: 1300 },
    campaigns: [{ id: "c1", name: "Unsent", sent: 0, openRate: 0, replyRate: 0, status: "draft" }],
    history: [{ date: "2026-11", revenue: previousValue, spend: 0 }, { date: "2026-12", revenue: 500, spend: 20 }],
    comparison: {
        current: period("2026-12-01", "2026-12-23", 500, aiCost.current),
        previous: period("2026-11-01", "2026-11-23", previousValue, aiCost.previous),
    },
    undatedWins,
});

let container: HTMLDivElement;
let root: Root;
let mounts = 0;

const show = async (previousValue: number, undatedWins = 0, aiCost?: { current: number; previous: number }) => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => response(previousValue, undatedWins, aiCost) }) as Response));
    // A new key each time: the page only fetches when it mounts.
    await act(async () => { root.render(<ROIDashboardPage key={++mounts} />); });
    await act(async () => { await Promise.resolve(); });
    return container.textContent ?? "";
};

beforeEach(() => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
});
afterEach(async () => {
    await act(async () => { root.unmount(); });
    container.remove();
    vi.unstubAllGlobals();
});

describe("ROI page numbers", () => {
    it("names each number for what it is", async () => {
        const text = await show(400);

        for (const label of ["Won deal value", "AI usage cost", "All deals marked won", "Emails sent"]) expect(text).toContain(label);
        for (const wrong of ["Total Revenue", "Marketing Spend", "Return on Ad Spend", "Attributed to AI", "Efficiency", "Total Pipeline Value", "Revenue", "650%"]) {
            expect(text).not.toContain(wrong);
        }
    });

    it("says AI usage cost is not a lifetime total", async () => {
        expect(await show(400)).toContain("Recorded AI model usage, kept for 60 days.");
    });

    it("shows a few cents of AI usage as cents, not $0", async () => {
        expect(await show(400, 0, { current: 0.03, previous: 0.02 })).toContain("This month so far $0.03, vs $0.02 for 1 to 23 Nov");
    });

    it("exports the new names, and says which AI cost figures only reach back 60 days", async () => {
        await show(400);
        let exported: Blob | undefined;
        vi.stubGlobal("URL", Object.assign(URL, {
            createObjectURL: (blob: Blob) => { exported = blob; return "blob:roi"; },
            revokeObjectURL: () => {},
        }));
        const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

        const button = Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.includes("Export Report"))!;
        await act(async () => { button.click(); });
        click.mockRestore();
        const csv = await new Promise<string>((resolve) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result));
            reader.readAsText(exported!);
        });

        expect(csv).toContain("Funnel & Totals (lifetime; AI usage cost covers the last 60 days)");
        expect(csv).toContain("(last 6 months; AI usage records are kept for 60 days)");
        expect(csv).toContain("emailsSent,opportunities,wins,winsWithNoDate,conversionRate,aiUsageCost,wonDealValue");
        expect(csv).toContain("month,wonDealValue,aiUsageCost");
        expect(csv).not.toMatch(/\b(roi|profit|revenue|spend)\b/i);
    });

    it("shows both numbers and the dates compared", async () => {
        const text = await show(400);

        expect(text).toContain("This month so far $500, vs $400 for 1 to 23 Nov");
        expect(text).toContain("This month so far $20, vs $0 for 1 to 23 Nov");
        expect(text).toContain("25%");
    });

    it("shows no percentage when last month was zero", async () => {
        const text = await show(0);

        expect(text).toContain("This month so far $500, vs $0 for 1 to 23 Nov");
        expect(text).not.toContain("100%");
    });

    it("says how many wins have no date", async () => {
        expect(await show(400, 2)).toContain("2 wins with no date");
        expect(await show(400, 1)).toContain("1 win with no date");
        expect(await show(400, 0)).not.toContain("with no date");
    });

    it("shows no open or reply rate for a campaign with nothing sent", async () => {
        await show(400);

        const row = container.querySelector("tbody tr")!.textContent;
        expect(row).toContain("Unsent");
        expect(row).not.toContain("%");
    });
});
