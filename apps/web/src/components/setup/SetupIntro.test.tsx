// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SETUP_INTRO_LINES, SETUP_INTRO_SEEN_KEY, SetupIntro } from "./SetupIntro";

describe("SetupIntro", () => {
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
    const dialog = () => document.querySelector("[role='dialog']");

    it("has the funnel say the three lines full-screen, then remembers it", () => {
        act(() => root.render(<SetupIntro />));
        expect(dialog()?.className).toContain("fixed inset-0");
        for (const [i, line] of SETUP_INTRO_LINES.entries()) {
            act(() => { vi.advanceTimersByTime(5000); });
            expect(dialog()?.textContent).toContain(line);
            click(i === SETUP_INTRO_LINES.length - 1 ? "Start setup" : "Next");
        }
        expect(dialog()).toBeNull();
        expect(localStorage.getItem(SETUP_INTRO_SEEN_KEY)).toBe("true");
    });

    it("Skip closes it and remembers it", () => {
        act(() => root.render(<SetupIntro />));
        click("Skip");
        expect(dialog()).toBeNull();
        expect(localStorage.getItem(SETUP_INTRO_SEEN_KEY)).toBe("true");
    });

    it("does not show again once seen", () => {
        localStorage.setItem(SETUP_INTRO_SEEN_KEY, "true");
        act(() => root.render(<SetupIntro />));
        expect(dialog()).toBeNull();
    });
});
