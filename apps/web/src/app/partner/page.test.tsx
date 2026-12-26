// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PartnerDashboardPage from "./page";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    root = createRoot(container);
});
afterEach(async () => {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
});

const show = async (earnings: unknown[]) => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ partner: { name: "Agency" }, links: [], earnings })));
    await act(async () => root.render(<PartnerDashboardPage />));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    return container.textContent;
};

describe("partner earnings", () => {
    it("shows what is on hold, payable and paid", async () => {
        const text = await show([{ currency: "USD", onHold: 1234, payable: 500, paid: 0 }]);
        expect(text).toContain("On hold$12.34");
        expect(text).toContain("To be paid$5.00");
        expect(text).toContain("Paid$0.00");
    });

    it("says so when there are no earnings yet", async () => {
        expect(await show([])).toContain("No earnings yet");
    });
});
