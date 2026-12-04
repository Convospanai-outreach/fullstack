// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SignalMetricsCard } from "./SignalMetricsCard";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => vi.unstubAllGlobals());

async function show(ok: boolean, body: unknown = {}) {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok, json: async () => body })));
    const container = document.createElement("div");
    const root = createRoot(container);
    await act(async () => root.render(<SignalMetricsCard />));
    await act(async () => {});
    return container;
}

describe("signal metrics card", () => {
    it("shows nothing while the switch is off", async () => {
        const container = await show(false);
        expect(fetch).toHaveBeenCalled();
        expect(container.innerHTML).toBe("");
    });

    it("shows the figures, and says when there is not enough data", async () => {
        const container = await show(true, {
            months: [
                { month: "2026-02", leads: { percent: null }, followUp: { medianHours: null, p75Hours: null } },
                { month: "2026-03", leads: { percent: 25 }, followUp: { medianHours: 2.5, p75Hours: 4.75 } },
            ],
        });
        const cells = [...container.querySelectorAll("tbody td")].map((td) => td.textContent);
        expect(cells).toEqual(["2026-02", "Not enough data", "Not enough data", "Not enough data", "2026-03", "2.5 h", "4.8 h", "25%"]);
    });
});
