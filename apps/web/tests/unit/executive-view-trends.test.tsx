// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

vi.mock("@/services/analytics/roi", () => ({
    ROIService: {
        getSummary: async () => ({
            funnel: { totalLeads: 5, totalSent: 10, opportunities: 1, wins: 3, conversionRate: 60 },
            financials: { spend: 200, revenue: 1500, roi: 650, profit: 1300 },
            campaigns: [],
            history: [],
        }),
    },
}));

import ExecutiveView from "../../src/components/dashboard/personas/ExecutiveView";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The cards used to pass the figure itself, or a fixed 1%, as the change since last month.
it("claims no change since last month, because none is worked out", async () => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    const container = document.createElement("div");
    const root = createRoot(container);
    await act(async () => { root.render(<ExecutiveView />); });
    await act(async () => { await Promise.resolve(); });

    expect(container.textContent).toContain("Return on AI usage cost");
    expect(container.textContent).not.toContain("vs last month");

    await act(async () => { root.unmount(); });
    vi.unstubAllGlobals();
});
