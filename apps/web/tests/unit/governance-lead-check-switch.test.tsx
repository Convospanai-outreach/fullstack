// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import GovernancePage from "@/app/(dashboard)/settings/governance/page";

let container: HTMLDivElement;
let root: Root;
const fetchMock = vi.fn();
const none = { COLD: 0, WARM: 0, HOT: 0 };
const preview = { rulesOn: false, now: none, then: none, moveCount: 0, moves: [], unknownOrigin: 0 };

beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset().mockImplementation((url: string) => Promise.resolve(new Response(JSON.stringify(url.endsWith("/lead-stages/preview") ? preview : { maxDailyActions: 100 }), { status: 200 })));
});
afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
});

it("has the lead check switch, off until someone turns it on, and saves only that change", async () => {
    await act(async () => { root.render(<SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}><GovernancePage /></SWRConfig>); await new Promise((r) => setTimeout(r, 0)); });
    const box = container.querySelector<HTMLInputElement>('input[aria-label="Check leads before the first message"]')!;
    expect(box.checked).toBe(false);
    expect(container.querySelector('a[href="/leads/checks"]')!.textContent).toContain("Read 50 checks first: at least 45 should match your own call");
    await act(async () => box.click());
    expect(box.checked).toBe(true);
    await act(async () => { [...container.querySelectorAll("button")].find((b) => b.textContent === "Apply Governance Policy")!.click(); });
    const [url, init] = fetchMock.mock.calls.at(-1)!;
    expect(url).toMatch(/\/settings\/governance$/);
    expect(init.method).toBe("PUT");
    expect(JSON.parse(init.body)).toEqual({ requiresLeadCheck: true });
});

it("has the points switch with its preview, off until someone turns it on, and reads the preview again once saved", async () => {
    const previewReads = () => fetchMock.mock.calls.filter(([url]) => url.endsWith("/lead-stages/preview")).length;
    await act(async () => { root.render(<SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}><GovernancePage /></SWRConfig>); await new Promise((r) => setTimeout(r, 0)); });
    await act(async () => new Promise((r) => setTimeout(r, 0)));
    const box = container.querySelector<HTMLInputElement>('input[aria-label="Score leads by points"]')!;
    expect(box.checked).toBe(false);
    expect(container.textContent).toContain("No lead would move.");
    expect(previewReads()).toBe(1);
    await act(async () => box.click());
    await act(async () => { [...container.querySelectorAll("button")].find((b) => b.textContent === "Apply Governance Policy")!.click(); });
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === "PUT")!;
    expect(JSON.parse(put[1].body)).toEqual({ usesStageRules: true });
    await vi.waitFor(() => expect(previewReads()).toBe(2));
});
