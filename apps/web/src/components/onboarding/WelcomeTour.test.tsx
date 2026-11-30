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
