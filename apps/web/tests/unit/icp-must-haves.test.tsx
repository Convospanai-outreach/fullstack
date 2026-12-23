// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import ICPBuilderPage from "@/app/(dashboard)/icp-builder/page";
import SavedProfileMarkets from "@/app/(dashboard)/icp-builder/SavedProfileMarkets";

const json = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status }));

describe("must-haves of an audience", () => {
    let container: HTMLDivElement;
    let root: Root;
    let icps: unknown[];
    const fetchMock = vi.fn();
    const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const render = async (ui: React.ReactNode) => { await act(async () => root.render(ui)); await flush(); };
    const boxes = () => Object.fromEntries([...container.querySelectorAll("label")].filter((l) => l.querySelector('input[type="checkbox"]') && /^(Role|Place|Industry|Company size)/.test(l.textContent!))
        .map((l) => [l.textContent!, l.querySelector("input")!]));
    const ticked = () => Object.entries(boxes()).filter(([, box]) => box.checked).map(([label]) => label);
    const click = async (el: HTMLElement) => { await act(async () => el.click()); await flush(); };
    const press = (text: string) => click([...container.querySelectorAll("button")].find((b) => b.textContent!.trim() === text)!);
    const type = async (el: HTMLInputElement, value: string) => {
        await act(async () => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
            el.dispatchEvent(new Event("input", { bubbles: true }));
        });
    };
    const saved = () => JSON.parse(fetchMock.mock.calls.filter(([url, init]) => init?.method === "PUT" || url.endsWith("/icp-builder/create")).at(-1)![1].body).criteria;

    beforeEach(() => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
        icps = [];
        vi.stubGlobal("fetch", fetchMock);
        fetchMock.mockReset().mockImplementation((url: string, init?: RequestInit) =>
            url.endsWith("/icp-builder/list") ? json(200, { icps })
                : url.endsWith("/agents/icp") ? json(200, { keywords: [], booleanString: "", personaHook: "", mustHaves: ["employees"] })
                : init?.method ? json(200, { ok: true }) : json(404, {}));
    });
    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        vi.unstubAllGlobals();
    });

    it("ticks role and place on an audience that never had a choice saved, and says when a tick has no effect yet", async () => {
        icps = [{ id: "i1", name: "Clinics", criteria: { role: "CFO", industry: "Health" } }];
        await render(<SavedProfileMarkets />);
        expect(ticked()).toEqual(["Role", "Place (not set, no effect yet)"]);
        await click(boxes()["Industry"]!);
        await click(boxes()["Company size"]!);
        expect(ticked()).toEqual(["Role", "Place (not set, no effect yet)", "Industry", "Company size (not set, no effect yet)"]);
        await type(container.querySelector('input[placeholder^="e.g. India"]')!, "India");
        expect(ticked()).toContain("Place");
        expect(container.textContent).toContain("A lead that is known to be wrong on a ticked item is rejected.");
    });

    it("saves a changed tick, and an empty list stays empty", async () => {
        icps = [{ id: "i1", name: "Clinics", criteria: { role: "CFO", geographies: ["India"], mustHaves: ["role"] } }];
        await render(<SavedProfileMarkets />);
        expect(ticked()).toEqual(["Role"]);
        await click(boxes()["Role"]!);
        await press("Save");
        expect(saved()).toEqual({ role: "CFO", geographies: ["India"], mustHaves: [] });
        expect(ticked()).toEqual([]);
    });

    it("does not send the ticks when only something else was edited, so an older tab cannot reset them", async () => {
        icps = [{ id: "i1", name: "Clinics", criteria: { role: "CFO", geographies: ["India"], mustHaves: ["role"] } }];
        await render(<SavedProfileMarkets />);
        await type(container.querySelector('input[placeholder^="e.g. India"]')!, "India, UAE");
        await press("Save");
        expect(saved()).toEqual({ role: "CFO", geographies: ["India", "UAE"] });
        expect(ticked()).toEqual(["Role"]);
    });

    it("sends a changed tick once, so a later save of something else does not write it again", async () => {
        icps = [{ id: "i1", name: "Clinics", criteria: { role: "CFO", geographies: ["India"], mustHaves: ["role"] } }];
        await render(<SavedProfileMarkets />);
        await click(boxes()["Industry"]!);
        await press("Save");
        expect(saved().mustHaves).toEqual(["role", "industry"]);
        await type(container.querySelector('input[placeholder^="e.g. India"]')!, "India, UAE");
        await press("Save");
        expect(saved()).toEqual({ role: "CFO", geographies: ["India", "UAE"] });
        expect(ticked()).toEqual(["Role", "Industry (not set, no effect yet)"]);
    });

    it("asks for a job title only where an audience names none, because its leads cannot be checked without one", async () => {
        icps = [{ id: "i1", name: "Default audience", criteria: { description: "x" } }, { id: "i2", name: "Clinics", criteria: { role: "CFO" } }];
        await render(<SavedProfileMarkets />);
        const titles = [...container.querySelectorAll<HTMLInputElement>('input[aria-label^="Job titles"]')];
        expect(titles.map((t) => t.getAttribute("aria-label"))).toEqual(["Job titles for Default audience"]);
        await type(titles[0]!, "Facility Head, CFO");
        await press("Save");
        expect(saved()).toEqual({ description: "x", geographies: [], buyerTitles: ["Facility Head", "CFO"] });
    });

    it("saves the ticks of a new audience as they are shown, whatever the AI answers", async () => {
        await render(<ICPBuilderPage />);
        expect(ticked()).toEqual(["Role (not set, no effect yet)", "Place (not set, no effect yet)"]);
        await type(container.querySelector('input[placeholder^="e.g. B2B SaaS"]')!, "Health");
        await click(boxes()["Industry"]!);
        await click(boxes()["Place (not set, no effect yet)"]!);
        await press("Generate ICP");
        await press("Save Profile");
        expect(saved().mustHaves).toEqual(["role", "industry"]);
    });
});
