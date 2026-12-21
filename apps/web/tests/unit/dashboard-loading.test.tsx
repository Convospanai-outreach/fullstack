// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import DashboardLoading from "../../src/app/(dashboard)/loading";

describe("dashboard loading screen", () => {
    it("announces itself to screen readers and shows placeholders", async () => {
        const container = document.createElement("div");
        const root = createRoot(container);
        await act(async () => { root.render(<DashboardLoading />); });
        const status = container.querySelector('[role="status"]');
        expect(status?.getAttribute("aria-busy")).toBe("true");
        expect(status?.textContent).toContain("Loading");
        expect(container.querySelectorAll(".shimmer").length).toBeGreaterThanOrEqual(4);
        await act(async () => { root.unmount(); });
    });
});
