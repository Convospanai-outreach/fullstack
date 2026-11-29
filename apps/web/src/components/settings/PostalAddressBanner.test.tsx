// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PostalAddressBanner } from "./PostalAddressBanner";

describe("PostalAddressBanner", () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
    });

    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        vi.unstubAllGlobals();
    });

    async function renderWith(body: unknown) {
        vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })));
        await act(async () => {
            root.render(<PostalAddressBanner />);
        });
        await act(async () => {});
    }

    it("asks for the address when the team has none", async () => {
        await renderWith({ mailingAddress: null });
        expect(container.textContent).toContain("Add your business postal address before sending.");
        expect(container.querySelector("a")?.getAttribute("href")).toBe("/settings/general");
    });

    it("shows nothing once the address is set", async () => {
        await renderWith({ mailingAddress: "1 Main St, Pune" });
        expect(container.textContent).toBe("");
    });

    it("shows nothing when there is no active team", async () => {
        await renderWith({ mailingAddress: null, noTeam: true });
        expect(container.textContent).toBe("");
    });

    it("shows nothing when the settings could not be read", async () => {
        await renderWith({ mailingAddress: null, degraded: true });
        expect(container.textContent).toBe("");
    });
});
