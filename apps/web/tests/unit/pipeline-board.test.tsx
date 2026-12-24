// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { toast } = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn(), promise: vi.fn() } }));
vi.mock("sonner", () => ({ toast }));

import PipelinePage from "@/app/(dashboard)/pipeline/page";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const lead = (id: string, pipelineState: string, intentScore = 0) => ({ id, fullName: id, company: "Acme", pipelineState, intentScore, updatedAt: "2026-12-01T00:00:00Z" });

describe("pipeline board", () => {
    let container: HTMLDivElement;
    let root: Root;
    let quiet: () => Response;
    const fetchMock = vi.fn();
    const settle = async () => { for (let i = 0; i < 3; i++) await act(async () => new Promise((r) => setTimeout(r, 0))); };
    const card = (id: string) => [...container.querySelectorAll<HTMLElement>(".glass")].find((el) => el.textContent?.includes(id))!;

    beforeEach(async () => {
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
        vi.clearAllMocks();
        vi.stubGlobal("fetch", fetchMock);
        quiet = () => json(200, { leads: [{ leadId: "hot-quiet", quietDays: 21 }, { leadId: "warm-lead", quietDays: 30 }] });
        fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
            if (init?.method === "PATCH") return json(409, { error: "This lead is already further along." });
            if (url.endsWith("/lead-stages/quiet")) return quiet();
            if (url.endsWith("/leads")) return json(200, { data: { leads: [lead("hot-quiet", "HOT", 0.2), lead("hot-active", "HOT"), lead("warm-lead", "WARM", 0.9)] } });
            if (url.includes("/pipeline/tasks")) return json(200, { data: [] });
            return json(200, { data: { totalValue: 5 } });
        });
    });
    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        vi.unstubAllGlobals();
    });
    const render = async () => {
        await act(async () => root.render(<PipelinePage />));
        await settle();
    };

    it("marks only the Hot leads that went quiet", async () => {
        await render();
        expect(card("hot-quiet").textContent).toContain("Quiet 21 days");
        expect(card("hot-active").textContent).not.toContain("Quiet");
        expect(card("warm-lead").textContent).not.toContain("Quiet");
    });

    it.each([
        ["answers with an error", () => json(500, { error: "no" })],
        ["cannot be reached", () => { throw new Error("offline"); }],
    ])("shows the board without the marks when that call %s", async (_, answer) => {
        quiet = answer;
        await render();
        expect(card("hot-quiet")).toBeDefined();
        expect(container.textContent).not.toContain("Quiet");
        expect(toast.error).not.toHaveBeenCalled();
    });

    it("colours the score bar by the lead's stage, not by the score", async () => {
        await render();
        expect(card("hot-quiet").querySelector('[style="width: 20%;"]')!.className).toContain("bg-destructive");
        expect(card("warm-lead").querySelector('[style="width: 90%;"]')!.className).toContain("bg-warning");
    });

    it("keeps the card in its column and shows the reason when a move is refused", async () => {
        await render();
        const select = card("hot-active").querySelector("select")!;
        await act(async () => {
            Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(select, "COMPLETED");
            select.dispatchEvent(new Event("change", { bubbles: true }));
        });
        await settle();
        const [url, init] = fetchMock.mock.calls.find(([, i]) => i?.method === "PATCH")!;
        expect(url).toMatch(/\/pipeline\/leads\/hot-active$/);
        expect(JSON.parse(init.body)).toEqual({ status: "COMPLETED" });
        expect(toast.error).toHaveBeenCalledWith("This lead is already further along.");
        expect(toast.success).not.toHaveBeenCalled();
        const hot = [...container.querySelectorAll("h3")].find((h) => h.textContent?.startsWith("Hot"))!.closest(".flex-col")!;
        expect(hot.textContent).toContain("hot-active");
        expect(select.value).toBe("");
        expect(select.disabled).toBe(false);
    });
});
