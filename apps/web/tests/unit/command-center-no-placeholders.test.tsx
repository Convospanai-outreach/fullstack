// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CommandCenterPage from "../../src/app/(dashboard)/command-center/page";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
const json = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => body }) as Response;

async function render(fetchImpl: (url: string) => Promise<Response>) {
    vi.stubGlobal("fetch", vi.fn(fetchImpl));
    await act(async () => { root.render(<CommandCenterPage />); });
    await act(async () => { await Promise.resolve(); });
}

describe("command center numbers", () => {
    beforeEach(() => {
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
    });
    afterEach(async () => {
        await act(async () => { root.unmount(); });
        container.remove();
        vi.unstubAllGlobals();
    });

    it("shows dashes and an error banner, not made-up numbers, when the APIs fail", async () => {
        await render(async () => json({}, false));
        const text = container.textContent ?? "";
        expect(text).toContain("Could not load");
        expect(text).toContain("Review Queue (–)");
        expect(text).not.toMatch(/Review Queue \(12\)/);
        expect(text).not.toContain("0.8%");
    });

    it("shows a real zero instead of falling back to a placeholder", async () => {
        await render(async (url) => {
            if (url.includes("/leads")) return json({ leads: [] });
            if (url.includes("/mailboxes")) return json({ mailboxes: [] });
            if (url.includes("/campaigns")) return json([]);
            if (url.includes("/jobs")) return json([]);
            return json({ ok: false });
        });
        const text = container.textContent ?? "";
        expect(text).toContain("Review Queue (0)");
        expect(text).toContain("0 Inboxes");
        expect(text).not.toContain("Could not load: review queue");
    });

    it("drops old numbers when a later refresh fails, so the banner is true", async () => {
        let ok = true;
        await render(async (url) => {
            if (!ok) return json({}, false);
            if (url.includes("/leads")) return json({ leads: [{ status: "PENDING_APPROVAL" }] });
            if (url.includes("/mailboxes")) return json({ mailboxes: [] });
            if (url.includes("/campaigns")) return json([]);
            if (url.includes("/jobs")) return json([]);
            return json({ ok: false });
        });
        expect(container.textContent).toContain("Review Queue (1)");
        ok = false;
        const retry = Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.includes("Refresh") || b.textContent?.includes("Retry")) as HTMLButtonElement;
        await act(async () => { retry.click(); });
        await act(async () => { await Promise.resolve(); });
        expect(container.textContent).toContain("Review Queue (–)");
    });
});
