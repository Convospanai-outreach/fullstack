// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { ViewOnlyBanner, ViewOnlyMode } from "./ViewOnlyMode";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("ViewOnlyMode", () => {
    it("marks the whole page view-only while mounted, so dialogs are covered too", () => {
        const host = document.createElement("div");
        document.body.appendChild(host);
        const root = createRoot(host);
        act(() => root.render(<><ViewOnlyMode /><ViewOnlyBanner /></>));

        expect(document.documentElement.dataset["viewOnly"]).toBe("true");
        expect(host.querySelector("[role=status]")?.textContent).toMatch(/view-only access/i);

        act(() => root.unmount());
        expect(document.documentElement.dataset["viewOnly"]).toBeUndefined();
        host.remove();
    });
});
