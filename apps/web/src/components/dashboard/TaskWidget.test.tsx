// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { toast } = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("sonner", () => ({ toast }));

import { TaskWidget } from "./TaskWidget";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

describe("task list", () => {
    let container: HTMLDivElement;
    let root: Root;
    const fetchMock = vi.fn();
    const settle = async () => { for (let i = 0; i < 3; i++) await act(async () => new Promise((r) => setTimeout(r, 0))); };
    const task = { id: "t1", title: "LinkedIn: Send message to Ravi", description: "Send message: https://www.linkedin.com/in/ravi\n\nSuggested message:\n\nHi Ravi", status: "TODO", priority: "MEDIUM", lead: { id: "lead-1", fullName: "Ravi" }, user: { name: "Asha" } };

    beforeEach(() => {
        container = document.body.appendChild(document.createElement("div"));
        root = createRoot(container);
        vi.clearAllMocks();
        vi.stubGlobal("fetch", fetchMock);
    });
    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        vi.unstubAllGlobals();
    });
    const render = async () => { await act(async () => root.render(<TaskWidget />)); await settle(); };

    it("shows open tasks with the whole message, whose it is and the lead", async () => {
        fetchMock.mockResolvedValue(json(200, { success: true, data: [task] }));
        await render();

        expect(fetchMock.mock.calls[0]![0]).toMatch(/\/pipeline\/tasks\?status=TODO$/);
        expect(container.textContent).toContain("Hi Ravi");
        expect(container.textContent).toContain("Asha");
        expect(container.querySelector('a[href="/leads/lead-1"]')).not.toBeNull();
    });

    it("marks a task done and takes it off the list", async () => {
        fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => json(200, { success: true, data: init?.method === "PATCH" || fetchMock.mock.calls.length > 2 ? [] : [task] }));
        await render();
        await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Mark done: LinkedIn: Send message to Ravi"]')!.click());
        await settle();

        expect(JSON.parse(fetchMock.mock.calls[1]![1].body)).toEqual({ status: "DONE" });
        expect(container.textContent).not.toContain("Hi Ravi");
    });

    it("says that the list could not be loaded instead of showing it empty", async () => {
        fetchMock.mockResolvedValue(json(500, { error: "no" }));
        await render();
        expect(container.textContent).toContain("Tasks could not be loaded");
        expect(container.textContent).not.toContain("No open tasks");
    });
});
