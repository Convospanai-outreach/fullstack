// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import WelcomeTour from "./WelcomeTour";

describe("WelcomeTour", () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
        vi.useFakeTimers();
        localStorage.clear();
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
    });

    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        vi.useRealTimers();
    });

    const click = (label: string) => act(() => {
        [...document.querySelectorAll("button")].find((b) => b.textContent === label)!.click();
    });

    it("shows the three intro messages even before the page has a heading", () => {
        act(() => root.render(<WelcomeTour />));
        act(() => { vi.advanceTimersByTime(1000); });

        expect(document.body.textContent).toContain("Step 1 of 9");
        expect(document.body.textContent).toContain("Let's Craft Your Funnel.");
        click("Next");
        expect(document.body.textContent).toContain("Let's power up your engine.");
        click("Next");
        expect(document.body.textContent).toContain("integrate your LinkedIn and add your WhatsApp.");
    });

    it("remembers a skipped tour", () => {
        act(() => root.render(<WelcomeTour />));
        act(() => { vi.advanceTimersByTime(1000); });
        click("Skip");

        expect(localStorage.getItem("convo_tour_seen")).toBe("true");
        expect(document.body.textContent).not.toContain("Let's Craft Your Funnel.");
    });
});
