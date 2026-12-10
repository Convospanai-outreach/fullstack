// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/api/browserBase", () => ({ getBrowserApiBase: () => "/api/proxy" }));

import { IcpFitBreakdown } from "@/components/leads/IcpFitBreakdown";
import { WhyTheyBuyFields } from "@/components/icp/WhyTheyBuyFields";
import SavedProfileMarkets from "@/app/(dashboard)/icp-builder/SavedProfileMarkets";
import { EMPTY_WHY_THEY_BUY, whyTheyBuyCriteria, type WhyTheyBuyForm } from "@/modules/icp-builder/whyTheyBuy";
import { leadFitView } from "@/lib/icpScoring";

const json = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status }));
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

describe("ICP fit screens", () => {
    let container: HTMLDivElement;
    let root: Root;
    const fetchMock = vi.fn();

    beforeEach(() => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
        vi.stubGlobal("fetch", fetchMock);
    });
    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        vi.unstubAllGlobals();
        fetchMock.mockReset();
    });

    it("shows each part, how much was checked, the deal role and the value", async () => {
        const view = leadFitView(
            { name: "Agencies", criteria: { industries: ["SaaS"], jobTitles: ["Marketing"], budgetOwners: ["CMO"], challengeSignals: ["no_online_booking"], dealValue: 10000 } },
            { jobTitle: "Marketing Manager", enrichedData: { industry: "Restaurants" } },
        )!;
        await act(async () => root.render(<IcpFitBreakdown view={view} />));
        const text = container.textContent ?? "";
        expect(text).toContain("ICP fit: Agencies");
        // Industry 15 + role 15 + budget owner 10 checked; role matched: 15 of 40.
        expect(text).toContain("Fit 38% · 3 of 4 checked");
        expect(text).toContain("IndustryDoesn't match");
        expect(text).toContain("RoleMatches");
        expect(text).toContain("Budget ownerDoesn't match");
        expect(text).toContain("Business challengeUnknown");
        expect(text).toContain("In the deal" + "Buyer");
        expect(text).toContain("$3,800");
        expect(text).toContain("Website signs not checked yet");
    });

    it("ticks and unticks website signs", async () => {
        let latest: WhyTheyBuyForm = EMPTY_WHY_THEY_BUY;
        function Harness() {
            const [v, setV] = useState(EMPTY_WHY_THEY_BUY);
            latest = v;
            return <WhyTheyBuyFields value={v} onChange={setV} />;
        }
        await act(async () => root.render(<Harness />));
        const box = [...container.querySelectorAll("label")].find((l) => l.textContent === "No online booking")!.querySelector("input")!;
        expect(box.checked).toBe(true);
        await act(async () => box.click());
        expect(latest.challengeSignals).not.toContain("no_online_booking");
        expect(container.querySelectorAll("select option").length).toBe(4);
    });

    it("saves why-they-buy changes into a saved profile and keeps its other criteria", async () => {
        fetchMock.mockImplementation((url: string, init?: RequestInit) =>
            init?.method === "PUT" ? json(200, { ok: true }) : json(200, { icps: [{ id: "i1", name: "SaaS", criteria: { industry: "SaaS", geographies: ["US"] } }] }),
        );
        await act(async () => root.render(<SavedProfileMarkets />));
        await flush();
        const open = [...container.querySelectorAll("button")].find((b) => b.textContent === "Why they buy")!;
        await act(async () => open.click());
        const owners = container.querySelector<HTMLInputElement>("#icp-budget-owners")!;
        await act(async () => {
            const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
            set.call(owners, "CFO");
            owners.dispatchEvent(new Event("input", { bubbles: true }));
        });
        const save = [...container.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Save")!;
        await act(async () => save.click());
        await flush();
        const put = fetchMock.mock.calls.find(([, init]) => init?.method === "PUT")!;
        const body = JSON.parse(put[1].body as string);
        expect(body.criteria).toEqual({
            industry: "SaaS",
            geographies: ["US"],
            ...whyTheyBuyCriteria({ ...EMPTY_WHY_THEY_BUY, challengeSignals: [], triggerSignals: [], budgetOwners: "CFO" }),
        });
    });
});
