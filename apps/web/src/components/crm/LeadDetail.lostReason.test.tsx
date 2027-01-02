// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { LeadDetail } from "./LeadDetail";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

// The other panels load their own data and are not under test.
vi.mock("@/components/crm/LeadWorkflowRail", () => ({ LeadWorkflowRail: () => null }));
vi.mock("./LeadCustomFieldsPanel", () => ({ default: () => null }));
vi.mock("@/components/leads/NetjanaIntelCard", () => ({ NetjanaIntelCard: () => null }));

const lead = { id: "lead-1", fullName: "Asha Rao", company: "Acme", jobTitle: "CFO", location: "Pune", linkedIn: "", status: "REPLIED", pipelineState: "HOT" };
const LOST = { ...lead, status: "LOST", pipelineState: "CLOSED_LOST", lostAt: "2026-11-02T10:00:00.000Z" };
let answer: () => Response;
const fetchMock = vi.fn(async (url: string, init?: RequestInit) =>
    init?.method === "POST" && url.endsWith("/journey") ? answer() : new Response(JSON.stringify({ error: "not under test" })));

let container: HTMLDivElement;
let root: Root;
let shows = 0;

// React only sees a change made through the element's own value setter.
function change(el: HTMLInputElement | HTMLSelectElement, value: string) {
    act(() => {
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, value);
        el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
    });
}
const pick = (option: string) => change(container.querySelector<HTMLOptionElement>(`option[value="${option}"]`)!.closest("select")!, option);
const labelled = (text: RegExp) => ([...container.querySelectorAll("label")].find((label) => text.test(label.textContent ?? ""))?.control ?? null);
const reason = () => labelled(/why was it lost/i) as HTMLSelectElement | null;
const note = () => labelled(/in a few words/i) as HTMLInputElement | null;
const hint = () => document.getElementById(reason()!.getAttribute("aria-describedby")!)!.textContent;

const show = async (shown: object) => {
    await act(async () => root.render(<LeadDetail key={shows++} lead={shown as never} />));
    pick("CLOSED");
};
async function submit() {
    fetchMock.mockClear();
    await act(async () => [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Update Journey"))!.click());
    return JSON.parse(String(fetchMock.mock.calls.find(([url]) => url.endsWith("/leads/lead-1/journey"))![1]!.body));
}

beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    // As an older API answers: it knows no reasons.
    answer = () => new Response(JSON.stringify({ success: true, lead: { ...lead, status: "LOST", pipelineState: "CLOSED_LOST", lostAt: "2026-12-20T10:00:00.000Z" } }));
    vi.stubGlobal("fetch", fetchMock);
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
});
afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
});

describe("why a deal was lost, on the close form", () => {
    it("is asked for only when the lead is closed as lost or not relevant", async () => {
        await show(lead);
        expect(reason()).toBeNull();
        pick("WON");
        expect(reason()).toBeNull();
        for (const outcome of ["LOST", "NOT_RELEVANT"]) {
            pick(outcome);
            expect([...reason()!.options].map((option) => option.textContent)).toEqual([
                "Not given", "Price", "No budget", "Bad timing", "Chose a competitor", "Already has a solution", "Not a fit", "No response", "Other",
            ]);
        }
    });

    it("may be left out", async () => {
        await show(lead);
        pick("LOST");
        expect(hint()).toMatch(/optional/i);
        const body = await submit();
        expect(body).toMatchObject({ status: "CLOSED", outcome: "LOST" });
        expect(body).not.toHaveProperty("lostReason");
        expect(body).not.toHaveProperty("lostNote");
    });

    it("is sent, with a note only for Other", async () => {
        await show(lead);
        pick("LOST");
        expect(note()).toBeNull();
        pick("OTHER");
        expect(note()!.maxLength).toBe(200);
        expect(document.getElementById(note()!.getAttribute("aria-describedby") ?? "")?.textContent).toBe("Optional. Up to 200 characters.");
        change(note()!, "Merged with a rival");
        expect(await submit()).toMatchObject({ lostReason: "OTHER", lostNote: "Merged with a rival" });

        pick("LOST");
        pick("OTHER");
        change(note()!, "left over");
        pick("PRICE");
        const body = await submit();
        expect(body).toMatchObject({ lostReason: "PRICE" });
        expect(body).not.toHaveProperty("lostNote");
    });

    it("is not sent once the outcome or the progress is changed", async () => {
        await show(lead);
        pick("LOST");
        pick("PRICE");
        pick("WON");
        expect(await submit()).not.toHaveProperty("lostReason");
        pick("LOST");
        pick("PRICE");
        pick("CONTACTED");
        expect(await submit()).not.toHaveProperty("lostReason");
    });

    it("starts empty again after a save, and stays filled in when the save fails", async () => {
        await show(lead);
        pick("LOST");
        pick("PRICE");
        answer = () => new Response(JSON.stringify({ error: "The lead changed meanwhile" }), { status: 409 });
        await submit();
        expect(toast.error).toHaveBeenCalledWith("The lead changed meanwhile");
        expect(reason()!.value).toBe("PRICE");
        answer = () => new Response(JSON.stringify({ success: true, lead }));
        await submit();
        pick("LOST");
        expect(reason()!.value).toBe("");
    });

    it("says what is saved on a lead that is already lost, and that leaving it empty keeps it", async () => {
        await show({ ...LOST, lostReason: "OTHER", lostNote: "Moved abroad" });
        pick("LOST");
        expect(reason()!.value).toBe("");
        expect(hint()).toBe('Saved now: Other. Leave this on "Not given" to keep it.');
        // The saved words are in the field, so what is sent is what the person sees.
        pick("OTHER");
        expect(note()!.value).toBe("Moved abroad");
        change(note()!, "");
        expect(await submit()).toMatchObject({ lostReason: "OTHER", lostNote: "" });
    });
});

describe("why a deal was lost, on the lead page", () => {
    it.each([
        [{ ...LOST, lostReason: "PRICE" }, "Reason: Price", `Lost on ${new Date(LOST.lostAt).toLocaleDateString()}`],
        [{ ...LOST, lostReason: "OTHER", lostNote: "Moved abroad" }, "Reason: Other (Moved abroad)", `Lost on ${new Date(LOST.lostAt).toLocaleDateString()}`],
        [{ ...LOST, lostAt: null, lostReason: "NO_BUDGET" }, "Reason: No budget", "Outcome summary"],
    ])("is shown under the date it was lost, if there is one: %o", async (shown, text, date) => {
        await show(shown);
        const line = [...container.querySelectorAll("p")].find((p) => p.textContent === text);
        expect(line?.previousElementSibling?.textContent).toBe(date);
    });

    it.each([
        ["none was given, or the API is older", LOST],
        ["the code is not known", { ...LOST, lostReason: "SOMETHING_NEW" }],
        ["the deal was won after all", { ...lead, status: "WON", pipelineState: "CLOSED_WON", wonAt: "2026-12-01T10:00:00.000Z", lostReason: "PRICE" }],
        ["a win with no date also says lost", { ...LOST, pipelineState: "CLOSED_WON", lostReason: "PRICE" }],
        ["the older status says won", { ...LOST, status: "CLOSED_WON", lostReason: "PRICE" }],
    ])("is left out when %s", async (_what, shown) => {
        await show(shown);
        expect([...container.querySelectorAll("p")].some((line) => line.textContent?.startsWith("Reason:"))).toBe(false);
    });
});
