// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import WelcomeTour from "./WelcomeTour";
import { SETUP_INTRO_DONE_EVENT } from "@/components/setup/SetupIntro";

describe("WelcomeTour", () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
        vi.useFakeTimers();
        localStorage.clear();
        Element.prototype.scrollIntoView = vi.fn();
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
    });

    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        document.getElementById("sb")?.remove();
        vi.useRealTimers();
    });

    it("walks the sidebar and remembers Skip", () => {
        const aside = document.createElement("aside");
        aside.id = "sb";
        aside.innerHTML = `<nav><a href="/dashboard">Home</a></nav>`;
        document.body.appendChild(aside);

        act(() => root.render(<WelcomeTour />));
        act(() => { vi.advanceTimersByTime(1100); });
        expect(document.body.textContent).toContain("Home: start here");

        act(() => {
            [...document.querySelectorAll("button")].find((b) => b.textContent === "Skip")!.click();
        });
        expect(localStorage.getItem("convo_tour_seen")).toBe("true");
    });

    it("keeps the message on screen and above the Cookie settings button for a target near the bottom", () => {
        const aside = document.createElement("aside");
        aside.id = "sb";
        aside.innerHTML = `<nav><a href="/dashboard">Home</a></nav>`;
        document.body.appendChild(aside);
        const heightSpy = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(180);
        const rectSpy = vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ top: 590, bottom: 620, left: 12, right: 220, height: 30, width: 208 } as DOMRect);
        vi.stubGlobal("innerHeight", 690);

        act(() => root.render(<WelcomeTour />));
        act(() => { vi.advanceTimersByTime(1100); });

        const tooltip = document.querySelector<HTMLElement>("[data-testid='tour-tooltip']")!;
        const top = parseFloat(tooltip.style.top);
        expect(top + 180).toBeLessThanOrEqual(690 - 48);
        // The arrow still points at the middle of the target (590 + 15), not at the moved message.
        const arrow = document.querySelector<HTMLElement>("[data-testid='tour-arrow']")!;
        expect(top + parseFloat(arrow.style.top) + 6).toBe(605);

        heightSpy.mockRestore();
        rectSpy.mockRestore();
        vi.unstubAllGlobals();
    });

    it("stays above the cookie dialog while it is open", () => {
        const aside = document.createElement("aside");
        aside.id = "sb";
        aside.innerHTML = `<nav><a href="/dashboard">Home</a></nav><div role="dialog" aria-label="Analytics cookie preferences"></div>`;
        document.body.appendChild(aside);
        const heightSpy = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(180);
        const rectSpy = vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ top: 590, bottom: 620, left: 12, right: 220, height: 30, width: 208 } as DOMRect);
        aside.querySelector("[role='dialog']")!.getBoundingClientRect = () => ({ top: 500 }) as DOMRect;
        vi.stubGlobal("innerHeight", 690);

        act(() => root.render(<WelcomeTour />));
        act(() => { vi.advanceTimersByTime(1100); });

        const tooltip = document.querySelector<HTMLElement>("[data-testid='tour-tooltip']")!;
        expect(parseFloat(tooltip.style.top) + 180).toBeLessThanOrEqual(500);

        heightSpy.mockRestore();
        rectSpy.mockRestore();
        vi.unstubAllGlobals();
    });

    it("on /setup waits for Tick's intro to finish", () => {
        window.history.pushState({}, "", "/setup");
        const aside = document.createElement("aside");
        aside.id = "sb";
        aside.innerHTML = `<nav><a href="/dashboard">Home</a></nav>`;
        document.body.appendChild(aside);

        act(() => root.render(<WelcomeTour />));
        act(() => { vi.advanceTimersByTime(5000); });
        expect(document.body.textContent).not.toContain("Home: start here");

        act(() => { window.dispatchEvent(new Event(SETUP_INTRO_DONE_EVENT)); });
        act(() => { vi.advanceTimersByTime(1100); });
        expect(document.body.textContent).toContain("Home: start here");
        window.history.pushState({}, "", "/");
    });
});
