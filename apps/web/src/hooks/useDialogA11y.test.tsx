// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ConfirmHost, confirmAction } from "@/components/ui/confirmAction";
import { useDialogA11y } from "./useDialogA11y";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Harness({ open, onClose }: { open: boolean; onClose: () => void }) {
    const ref = useDialogA11y<HTMLDivElement>(open, onClose);
    return (
        <div>
            <button id="opener">open</button>
            {open && (
                <div ref={ref} role="dialog" aria-modal="true" aria-label="Test">
                    <button id="first">first</button>
                    <button id="last">last</button>
                </div>
            )}
        </div>
    );
}

describe("useDialogA11y", () => {
    let container: HTMLDivElement;
    let root: Root;
    const render = (open: boolean, onClose = vi.fn()) => act(() => root.render(<Harness open={open} onClose={onClose} />));
    const key = (k: string, shiftKey = false) =>
        act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: k, shiftKey, bubbles: true, cancelable: true })); });

    beforeEach(() => {
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
    });
    afterEach(() => {
        act(() => root.unmount());
        container.remove();
    });

    it("moves focus into the dialog and back out on close", () => {
        render(false);
        const opener = document.getElementById("opener")!;
        opener.focus();
        render(true);
        expect(document.activeElement?.id).toBe("first");
        render(false);
        expect(document.activeElement).toBe(opener);
    });

    it("keeps Tab and Shift+Tab inside the dialog", () => {
        render(true);
        document.getElementById("last")!.focus();
        key("Tab");
        expect(document.activeElement?.id).toBe("first");
        key("Tab", true);
        expect(document.activeElement?.id).toBe("last");
    });

    it("calls onClose on Escape", () => {
        const onClose = vi.fn();
        render(true, onClose);
        key("Escape");
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("leaves keys to a question opened on top of it", async () => {
        const onClose = vi.fn();
        await act(async () => root.render(<><Harness open onClose={onClose} /><ConfirmHost /></>));
        let answer: Promise<boolean> | undefined;
        await act(async () => { answer = confirmAction("Sure?", "Yes"); });
        const question = [...document.querySelectorAll('[role="dialog"]')].find((d) => d.textContent?.includes("Sure?"))!;
        const press = (k: string) => act(async () => {
            document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
        });
        expect(question.contains(document.activeElement)).toBe(true);
        await press("Tab");
        expect(question.contains(document.activeElement)).toBe(true);
        await press("Escape");
        expect(await answer).toBe(false);
        expect(onClose).not.toHaveBeenCalled();
    });

    it("ignores keys while closed", () => {
        const onClose = vi.fn();
        render(false, onClose);
        key("Escape");
        expect(onClose).not.toHaveBeenCalled();
    });
});
