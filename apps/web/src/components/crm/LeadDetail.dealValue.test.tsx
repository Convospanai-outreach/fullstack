// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LeadDetail } from "./LeadDetail";

// The other panels load their own data and are not under test.
vi.mock("@/components/crm/LeadWorkflowRail", () => ({ LeadWorkflowRail: () => null }));
vi.mock("./LeadCustomFieldsPanel", () => ({ default: () => null }));
vi.mock("@/components/leads/NetjanaIntelCard", () => ({ NetjanaIntelCard: () => null }));

const lead = { id: "lead-1", fullName: "Asha Rao", company: "Acme", jobTitle: "CFO", location: "Pune", linkedIn: "", status: "CONTACTED", value: 700 };
const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({ error: "not under test" }), { status: 200 }));

let container: HTMLDivElement;
let root: Root;

// React only sees a change made through the element's own value setter.
function change(el: HTMLInputElement | HTMLSelectElement, value: string) {
    act(() => {
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, value);
        el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
    });
}
const select = (option: string) => {
    const el = container.querySelector<HTMLOptionElement>(`option[value="${option}"]`)!.closest("select")!;
    change(el, option);
};
const dealValueInput = () =>
    ([...container.querySelectorAll("label")].find((l) => /deal value/i.test(l.textContent ?? ""))?.control ?? null) as HTMLInputElement | null;

async function clickUpdate() {
    const button = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("Update Journey"))!;
    await act(async () => button.click());
    return fetchMock.mock.calls.find(([url, init]) => url.endsWith("/leads/lead-1/journey") && init?.method === "POST");
}
async function submit() {
    return JSON.parse(String((await clickUpdate())![1]!.body));
}
const hint = () => document.getElementById(dealValueInput()!.getAttribute("aria-describedby") ?? "")?.textContent;

describe("deal value on the won form", () => {
    beforeEach(async () => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        fetchMock.mockClear();
        vi.stubGlobal("fetch", fetchMock);
        container = document.body.appendChild(document.createElement("div"));
        root = createRoot(container);
        await act(async () => root.render(<LeadDetail lead={lead} />));
        select("CLOSED");
    });
    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        vi.unstubAllGlobals();
    });

    it("is asked for only when the deal is won, and sent as a number", async () => {
        expect(dealValueInput()).toBeNull();
        select("WON");
        change(dealValueInput()!, "12500.50");

        expect(await submit()).toMatchObject({ status: "CLOSED", outcome: "WON", dealValue: 12500.5 });
    });

    it("is not sent once the outcome is changed to lost", async () => {
        select("WON");
        change(dealValueInput()!, "900");
        select("LOST");

        expect(await submit()).not.toHaveProperty("dealValue");
    });

    it("rejects a negative amount on the field, and recovers once it is corrected", async () => {
        select("WON");
        expect(hint()).toMatch(/optional/i);
        change(dealValueInput()!, "-5");

        expect(await clickUpdate()).toBeUndefined();
        expect(dealValueInput()!.getAttribute("aria-invalid")).toBe("true");
        expect(hint()).toMatch(/0 or more/i);

        change(dealValueInput()!, "5");
        expect(dealValueInput()!.getAttribute("aria-invalid")).toBe("false");
        expect(await submit()).toMatchObject({ dealValue: 5 });
    });

    it("does not treat text the browser can't read as a blank amount", async () => {
        select("WON");
        // A browser reports "12e" as an empty value with badInput set; jsdom never sets it.
        Object.defineProperty(dealValueInput()!, "validity", { value: { valid: false, badInput: true } });

        expect(await clickUpdate()).toBeUndefined();
        expect(dealValueInput()!.getAttribute("aria-invalid")).toBe("true");
    });

    it("leaves the saved value alone when blank", async () => {
        select("WON");

        expect(await submit()).not.toHaveProperty("dealValue");
    });
});
