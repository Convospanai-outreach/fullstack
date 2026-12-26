// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { toast } = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("sonner", () => ({ toast }));

import StudioClient from "./StudioClient";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

describe("Studio save", () => {
    let root: Root;
    let container: HTMLElement;

    beforeEach(() => {
        vi.clearAllMocks();
        container = document.body.appendChild(document.createElement("div"));
        root = createRoot(container);
    });
    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        vi.unstubAllGlobals();
    });

    async function saveWith(response: { ok: boolean; json: () => Promise<unknown> }) {
        vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) =>
            init?.method === "POST" ? response : { ok: true, json: async () => ({ config: null }) }));
        await act(async () => root.render(<StudioClient />));
        const save = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Save"))!;
        await act(async () => save.click());
    }

    it("shows the reason the server gives for refusing a save", async () => {
        const error = "The slide outline field must be text of at most 5000 characters";
        await saveWith({ ok: false, json: async () => ({ error }) });

        expect(toast.error).toHaveBeenCalledWith(error);
        expect(toast.success).not.toHaveBeenCalled();
    });

    it("falls back to a general message when the server gives no reason", async () => {
        await saveWith({ ok: false, json: async () => { throw new Error("not JSON"); } });

        expect(toast.error).toHaveBeenCalledWith("Failed to save configuration");
    });
});
