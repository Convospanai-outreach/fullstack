// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import LeadChecksPage from "@/app/(dashboard)/leads/checks/page";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const report = {
    audiences: [{ id: "icp-1", name: "Hospitals" }, { id: "icp-2", name: "Schools" }],
    verdicts: [{ verdict: "REJECT", count: 5 }, { verdict: "PASS", count: 2 }, { verdict: "NOT_CHECKED", count: 1 }],
    reasons: [{ verdict: "REJECT", label: 'Wrong title: "Engineer"', count: 5 }, { verdict: "PASS", label: "Fits the audience", count: 2 }],
    sample: [{ id: "k1", jobTitle: "Facility Head", company: "Acme Hospitals", location: null, verdict: "PASS", label: "Fits the audience" }],
};
const json = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));

describe("lead check page", () => {
    let container: HTMLDivElement;
    let root: Root;
    const fetchMock = vi.fn();
    const settle = async () => { for (let i = 0; i < 3; i++) await act(async () => new Promise((r) => setTimeout(r, 0))); };
    const render = async () => {
        await act(async () => root.render(<SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}><LeadChecksPage /></SWRConfig>));
        await settle();
        return container.textContent ?? "";
    };

    beforeEach(() => {
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
        vi.stubGlobal("fetch", fetchMock);
        fetchMock.mockReset().mockImplementation(() => json(200, report));
    });
    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        vi.unstubAllGlobals();
    });

    it("says nothing is blocked, and shows the counts, the reasons and the sample", async () => {
        const text = await render();
        expect(text).toContain("Test run. Nothing is blocked yet.");
        expect(text).toContain("Reject5");
        expect(text).toContain("Pass2");
        expect(text).toContain("Not checked yet1");
        expect(text).toContain('Wrong title: "Engineer"');
        expect(text).toContain("Facility HeadAcme HospitalsUnknown");
        expect(fetchMock.mock.calls[0]![0]).toMatch(/\/lead-checks$/);
    });

    it("asks for one audience when it is picked", async () => {
        await render();
        const select = container.querySelector("select")!;
        await act(async () => {
            select.value = "icp-2";
            select.dispatchEvent(new Event("change", { bubbles: true }));
        });
        await settle();
        expect(fetchMock.mock.calls.at(-1)![0]).toMatch(/\/lead-checks\?icpId=icp-2$/);
    });

    it("says why there is nothing to show when no campaign has an audience", async () => {
        fetchMock.mockImplementation(() => json(200, { audiences: [], verdicts: [], reasons: [], sample: [] }));
        expect(await render()).toContain("No leads to check yet.");
    });

    it("shows an error instead of empty counts when the report does not load", async () => {
        fetchMock.mockImplementation(() => json(500, { error: "x" }));
        const text = await render();
        expect(container.querySelector('[role="alert"]')).not.toBeNull();
        expect(text).not.toContain("No leads to check yet.");
    });
});
