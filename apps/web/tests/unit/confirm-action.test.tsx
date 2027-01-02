// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfirmHost, confirmAction } from "../../src/components/ui/confirmAction";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
const button = (label: string) => [...document.body.querySelectorAll("button")].find((b) => b.textContent === label) as HTMLButtonElement;

describe("confirmAction", () => {
    beforeEach(() => {
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
    });
    afterEach(async () => {
        await act(async () => { root.unmount(); });
        container.remove();
    });

    it("falls back to the browser prompt when no host is mounted", async () => {
        const spy = vi.spyOn(window, "confirm").mockReturnValue(true);
        expect(await confirmAction("Sure?")).toBe(true);
        expect(spy).toHaveBeenCalledWith("Sure?");
        spy.mockRestore();
    });

    it("shows the message in a dialog and resolves true on the confirm button", async () => {
        await act(async () => { root.render(<ConfirmHost />); });
        let result: Promise<boolean> | undefined;
        await act(async () => { result = confirmAction("Delete this template?", "Delete"); });
        expect(document.body.textContent).toContain("Delete this template?");
        expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
        await act(async () => { button("Delete").click(); });
        expect(await result).toBe(true);
        expect(document.body.textContent).not.toContain("Delete this template?");
    });

    it("gives focus back to the button that asked", async () => {
        await act(async () => { root.render(<><button>Ask</button><ConfirmHost /></>); });
        button("Ask").focus();
        await act(async () => { void confirmAction("Remove it?"); });
        expect(document.activeElement).not.toBe(button("Ask"));
        await act(async () => { button("Cancel").click(); await new Promise((r) => setTimeout(r, 10)); });
        expect(document.activeElement).toBe(button("Ask"));
    });

    it("gives focus back to a clicked button the browser did not focus, as Safari does", async () => {
        await act(async () => { root.render(<><button onClick={() => void confirmAction("Remove it?")}><span>Ask</span></button><ConfirmHost /></>); });
        expect(document.activeElement).toBe(document.body);
        await act(async () => { button("Ask").querySelector("span")!.click(); });
        await act(async () => { button("Cancel").click(); await new Promise((r) => setTimeout(r, 10)); });
        expect(document.activeElement).toBe(button("Ask"));
    });

    it("prefers the focused control over a button clicked earlier", async () => {
        await act(async () => { root.render(<><button>Earlier</button><input /><ConfirmHost /></>); });
        await act(async () => { button("Earlier").click(); });
        const input = container.querySelector("input")!;
        input.focus();
        await act(async () => { void confirmAction("Remove it?"); });
        await act(async () => { button("Cancel").click(); await new Promise((r) => setTimeout(r, 10)); });
        expect(document.activeElement).toBe(input);
    });

    it("gives focus back to that button when a second question replaced the first", async () => {
        await act(async () => { root.render(<><button>Ask</button><ConfirmHost /></>); });
        button("Ask").focus();
        let first: Promise<boolean> | undefined;
        await act(async () => { first = confirmAction("First?"); });
        await act(async () => { void confirmAction("Second?"); });
        expect(await first).toBe(false);
        await act(async () => { button("Cancel").click(); await new Promise((r) => setTimeout(r, 10)); });
        expect(document.activeElement).toBe(button("Ask"));
    });

    it.each(["disabled", "removed"])("keeps focus beside a button that is %s once confirmed", async (after) => {
        function Asker() {
            const [busy, setBusy] = useState(false); // the request never ends in this test
            return (
                <section>
                    {!(busy && after === "removed") && (
                        <button disabled={busy} onClick={async () => { if (await confirmAction("Sure?", "Yes")) setBusy(true); }}>Ask</button>
                    )}
                </section>
            );
        }
        await act(async () => { root.render(<><Asker /><ConfirmHost /></>); });
        button("Ask").focus();
        await act(async () => { button("Ask").click(); });
        await act(async () => { button("Yes").click(); await new Promise((r) => setTimeout(r, 10)); });
        const section = container.querySelector("section")!;
        expect(document.activeElement).toBe(section);
        section.blur();
        expect(section.hasAttribute("tabindex")).toBe(false);
    });

    it("resolves false on Cancel", async () => {
        await act(async () => { root.render(<ConfirmHost />); });
        let result: Promise<boolean> | undefined;
        await act(async () => { result = confirmAction("Remove it?"); });
        await act(async () => { button("Cancel").click(); });
        expect(await result).toBe(false);
    });
});
