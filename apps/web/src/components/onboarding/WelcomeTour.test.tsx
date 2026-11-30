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
        Element.prototype.scrollIntoView = vi.fn(); // not implemented in jsdom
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

    it("opens with a full-screen splash of three screens that needs nothing on the page", () => {
        act(() => root.render(<WelcomeTour />));
        act(() => { vi.advanceTimersByTime(1000); });

        const splash = document.querySelector('[role="dialog"]')!;
        expect(splash.className).toContain("fixed inset-0");
        expect(splash.textContent).toContain("Let's Craft Your Funnel");
        click("Next");
        expect(document.body.textContent).toContain("Let's power up your engine");
        click("Next");
        expect(document.body.textContent).toContain("integrate your LinkedIn and add your WhatsApp");
        // Last screen hands over to the sidebar tour; with no sidebar here every step is skipped and the tour ends.
        click("Let's go");
        expect(document.querySelector('[role="dialog"]')).toBeNull();
        expect(localStorage.getItem("convo_tour_seen")).toBe("true");
    });

    it("continues to the sidebar tour after the splash", () => {
        document.body.insertAdjacentHTML("beforeend", '<aside id="sb"><nav><a href="/dashboard">Home</a></nav></aside>');
        act(() => root.render(<WelcomeTour />));
        act(() => { vi.advanceTimersByTime(1000); });
        click("Next");
        click("Next");
        click("Let's go");

        expect(document.body.textContent).toContain("Step 1 of 6");
        expect(document.body.textContent).toContain("Home: start here to see what needs you today.");
        document.getElementById("sb")!.remove();
    });

    it("remembers a skipped tour", () => {
        act(() => root.render(<WelcomeTour />));
        act(() => { vi.advanceTimersByTime(1000); });
        click("Skip");

        expect(localStorage.getItem("convo_tour_seen")).toBe("true");
        expect(document.body.textContent).not.toContain("Let's Craft Your Funnel");
    });
});
