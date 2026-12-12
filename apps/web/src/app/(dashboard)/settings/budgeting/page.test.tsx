// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api/browserBase", () => ({ getBrowserApiBase: () => "/api/proxy" }));

import UsagePage from "./page";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

describe("Usage page", () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
    });

    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        vi.unstubAllGlobals();
    });

    async function render(...responses: Array<{ status: number; body?: unknown }>) {
        const fetchMock = vi.fn();
        for (const { status, body } of responses) {
            fetchMock.mockResolvedValueOnce({ ok: status < 400, status, json: async () => body });
        }
        vi.stubGlobal("fetch", fetchMock);
        await act(async () => root.render(<UsagePage />));
    }

    const topUp = () => container.querySelector('a[href="/credits"]');
    const retry = () => [...container.querySelectorAll("button")].find((b) => b.textContent === "Try again");

    it("shows the balance, zero included, with the top-up link", async () => {
        await render({ status: 200, body: { balance: 0 } });

        expect(container.textContent).toContain("Available credits0");
        expect(topUp()).not.toBeNull();
    });

    it("tells a non-admin who manages credits, and offers no top-up", async () => {
        await render({ status: 403 });

        expect(container.textContent).toContain("Only a workspace admin or owner can see the balance and buy credits.");
        expect(topUp()).toBeNull();
        expect(retry()).toBeUndefined();
    });

    it("says the balance couldn't load, and loads it on retry", async () => {
        await render({ status: 500 }, { status: 200, body: { balance: 1250 } });

        expect(container.textContent).toContain("Couldn't load your balance.");

        await act(async () => retry()!.click());

        expect(container.textContent).toContain("1,250");
        expect(container.textContent).not.toContain("Couldn't load");
    });
});
