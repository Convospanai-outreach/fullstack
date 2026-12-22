// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { toast, confirmAction } = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() }, confirmAction: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/components/ui/confirmAction", () => ({ confirmAction }));

import LeadChecksPage from "@/app/(dashboard)/leads/checks/page";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const review = { icpId: "icp-1", audience: "Hospitals", verdict: "REVIEW", label: 'Title has no function: "Sr. Manager"', count: 12, engaged: 3 };
const reject = { icpId: "icp-2", audience: "Schools", verdict: "REJECT", label: 'Wrong title: "Engineer"', count: 5, engaged: 0 };
const report = {
    gateOn: false,
    audiences: [{ id: "icp-1", name: "Hospitals" }, { id: "icp-2", name: "Schools" }],
    verdicts: [{ verdict: "REJECT", count: 5 }, { verdict: "PASS", count: 2 }, { verdict: "NOT_CHECKED", count: 1 }],
    groups: [review, reject],
    decided: [{ icpId: "icp-1", audience: "Hospitals", label: 'Wrong title: "Nurse"', decision: "REJECT", by: "Priya", count: 4, remembered: true }],
    notReady: [{ icpId: "icp-3", audience: "Default audience" }],
    sample: [{ id: "k1", jobTitle: "Facility Head", company: "Acme Hospitals", location: null, verdict: "PASS", label: "Fits the audience" }],
};
const leads = { total: 12, leads: [{ leadId: "lead-1", fullName: "Ravi Kumar", jobTitle: "Sr. Manager", company: "Acme", location: "Pune", stage: "WARM" }] };
const json = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));

describe("lead check page", () => {
    let container: HTMLDivElement;
    let root: Root;
    const fetchMock = vi.fn();
    let page: unknown;
    let answer: () => Promise<Response>;
    const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => new Promise((r) => setTimeout(r, 0))); };
    const render = async () => {
        await act(async () => root.render(<SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}><LeadChecksPage /></SWRConfig>));
        await settle();
        return container.textContent ?? "";
    };
    const button = (name: string) => [...container.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name);
    const click = async (name: string) => {
        await act(async () => button(name)!.click());
        await settle();
    };
    const posts = () => fetchMock.mock.calls.filter(([, init]) => init?.method === "POST").map(([url, init]) => [url, JSON.parse(init.body)]);
    const reportReads = () => fetchMock.mock.calls.filter(([url]) => /\/lead-checks$/.test(url)).length;

    beforeEach(() => {
        container = document.createElement("div");
        document.body.appendChild(container);
        root = createRoot(container);
        vi.stubGlobal("fetch", fetchMock);
        vi.clearAllMocks();
        page = report;
        answer = () => json(200, { changed: 12, remembered: true });
        confirmAction.mockResolvedValue(true);
        fetchMock.mockImplementation((url: string, init?: RequestInit) =>
            init?.method === "POST" ? answer() : url.includes("/lead-checks/leads") ? json(200, leads) : json(200, page));
    });
    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        vi.unstubAllGlobals();
    });

    it("shows the counts, the groups to decide, what was decided and the sample", async () => {
        const text = await render();
        expect(text).toContain("Reject5");
        expect(text).toContain("Pass2");
        expect(text).toContain("Not checked yet1");
        expect(text).toContain('Title has no function: "Sr. Manager"');
        expect(text).toContain("Hospitals · 12 leads · 3 have shown interest");
        expect(text).toContain("Schools · 5 leads");
        expect(text).toContain("Hospitals · 4 leads · by Priya");
        expect(text).toContain("Remembered");
        expect(text).toContain("Facility HeadAcme HospitalsUnknown");
        expect(fetchMock.mock.calls[0]![0]).toMatch(/\/lead-checks$/);
    });

    it.each([
        [false, "Test run. Nothing is blocked."],
        [true, "On. A lead that is not Pass gets no first message until someone says yes."],
    ])("says the truth about the switch when it is %s, and links to it", async (gateOn, line) => {
        page = { ...report, gateOn };
        expect(await render()).toContain(line);
        expect(container.querySelector('a[href="/settings/governance"]')).not.toBeNull();
    });

    it("names an audience that cannot be checked and links to where it is fixed", async () => {
        expect(await render()).toContain("Default audience names no job title, so its leads cannot be checked");
        expect(container.querySelector('a[href="/icp-builder"]')).not.toBeNull();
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

    it("decides a group, says how many leads and that it is remembered, and loads the page again", async () => {
        await render();
        const before = reportReads();
        await click(`Wrong people: ${review.label}, Hospitals`);
        expect(posts()).toEqual([[expect.stringMatching(/\/lead-checks\/decide$/), { icpId: "icp-1", label: review.label, verdict: "REVIEW", decision: "REJECT" }]]);
        expect(toast.success).toHaveBeenCalledWith("12 leads marked as the wrong people. Later leads with the same reason get the same answer.");
        expect(reportReads()).toBe(before + 1);
    });

    it("does not promise later leads the same answer when it is not remembered", async () => {
        answer = () => json(200, { changed: 1, remembered: false });
        await render();
        await click(`Right people: ${review.label}, Hospitals`);
        expect(toast.success).toHaveBeenCalledWith("1 lead marked as the right person.");
    });

    it("offers only Right people for a group the rules rejected", async () => {
        const text = await render();
        expect(text).toContain("overrule the rules");
        expect(button(`Right people: ${reject.label}, Schools`)).toBeDefined();
        expect(button(`Wrong people: ${reject.label}, Schools`)).toBeUndefined();
    });

    it("asks first when Right people lets messages go out, and only then", async () => {
        await render();
        await click(`Right people: ${review.label}, Hospitals`);
        expect(confirmAction).not.toHaveBeenCalled();

        page = { ...report, gateOn: true };
        await act(async () => root.unmount());
        root = createRoot(container);
        await render();
        fetchMock.mockClear();
        await click(`Wrong people: ${review.label}, Hospitals`);
        expect(confirmAction).not.toHaveBeenCalled();
        fetchMock.mockClear();
        confirmAction.mockResolvedValue(false);
        await click(`Right people: ${review.label}, Hospitals`);
        expect(confirmAction.mock.calls[0]![0]).toContain("will go out");
        expect(posts()).toEqual([]);
        confirmAction.mockResolvedValue(true);
        await click(`Right people: ${review.label}, Hospitals`);
        expect(posts()).toHaveLength(1);
    });

    it("opens a group to its leads and decides one of them", async () => {
        await render();
        const opener = `See leads: ${review.label}, Hospitals`;
        expect(button(opener)!.getAttribute("aria-expanded")).toBe("false");
        await click(opener);
        expect(button(opener)!.getAttribute("aria-expanded")).toBe("true");
        const url = new URL(fetchMock.mock.calls.at(-1)![0], "http://x");
        expect(Object.fromEntries(url.searchParams)).toEqual({ icpId: "icp-1", verdict: "REVIEW", label: review.label });
        expect(container.textContent).toContain("Ravi Kumar");
        expect(container.textContent).toContain("Sr. Manager, Acme, Pune");
        expect(container.textContent).toContain("First 1 of 12 leads");
        await click("Show more leads");
        expect(new URL(fetchMock.mock.calls.at(-1)![0], "http://x").searchParams.get("limit")).toBe("200");
        fetchMock.mockClear();

        answer = () => json(200, { changed: 1, remembered: false });
        await click("Right person: Ravi Kumar");
        expect(posts()[0]![1]).toEqual({ icpId: "icp-1", label: review.label, verdict: "REVIEW", decision: "PASS", leadIds: ["lead-1"] });
        expect(toast.success).toHaveBeenCalledWith("1 lead marked as the right person.");
        expect(fetchMock.mock.calls.filter(([u]) => u.includes("/lead-checks/leads"))).toHaveLength(1);
    });

    it("says a decision is saved and loads the report again when the server's answer cannot be read", async () => {
        answer = () => Promise.resolve(new Response("", { status: 200 }));
        await render();
        const before = reportReads();
        await click('Undo: Wrong title: "Nurse", Hospitals');
        expect(toast.success).toHaveBeenCalledWith("Saved.");
        expect(reportReads()).toBe(before + 1);
    });

    it("undoes a decision", async () => {
        answer = () => json(200, { changed: 4, remembered: false });
        await render();
        await click('Undo: Wrong title: "Nurse", Hospitals');
        expect(posts()[0]![1]).toEqual({ icpId: "icp-1", label: 'Wrong title: "Nurse"', decision: null });
        expect(toast.success).toHaveBeenCalledWith("Undone for 4 leads. The rules decide again.");
    });

    it("asks before undoing a reason that has both answers, because undo takes back both", async () => {
        const [wrong] = report.decided;
        page = { ...report, decided: [wrong, { ...wrong, decision: "PASS", count: 40 }] };
        confirmAction.mockResolvedValue(false);
        await render();
        await click('Undo: Wrong title: "Nurse", Hospitals');
        expect(confirmAction.mock.calls[0]![0]).toContain("44 leads");
        expect(posts()).toEqual([]);
    });

    it("brings up more groups when the list is full, and stops offering when that is all", async () => {
        page = { ...report, groups: Array.from({ length: 100 }, (_, i) => ({ ...review, label: `Reason ${i + 1}` })) };
        expect(await render()).toContain("These are the first 100 groups.");
        await click("Show more groups");
        expect(fetchMock.mock.calls.at(-1)![0]).toMatch(/\/lead-checks\?limit=200$/);
        expect(button("Show more groups")).toBeUndefined();
    });

    it("shows a failed save and leaves the page as it was", async () => {
        let finish!: (r: Response) => void;
        answer = () => new Promise((r) => { finish = r; });
        const text = await render();
        const before = reportReads();
        await click(`Wrong people: ${review.label}, Hospitals`);
        expect(button(`Wrong people: ${review.label}, Hospitals`)!.disabled).toBe(true);
        expect(button('Undo: Wrong title: "Nurse", Hospitals')!.disabled).toBe(true);
        finish(new Response(JSON.stringify({ error: "Insufficient permissions" }), { status: 403 }));
        await settle();
        expect(toast.error).toHaveBeenCalledWith("Not saved. Insufficient permissions");
        expect(toast.success).not.toHaveBeenCalled();
        expect(reportReads()).toBe(before);
        expect(container.textContent).toBe(text);
        expect(button(`Wrong people: ${review.label}, Hospitals`)!.disabled).toBe(false);

        answer = () => Promise.reject(new TypeError("Failed to fetch"));
        await click(`Wrong people: ${review.label}, Hospitals`);
        expect(toast.error).toHaveBeenLastCalledWith("Not saved. Try again.");
    });

    it("shows the first ten groups and the rest on request", async () => {
        page = { ...report, groups: Array.from({ length: 12 }, (_, i) => ({ ...review, label: `Reason ${i + 1}` })) };
        expect(await render()).not.toContain("Reason 11");
        await click("Show all 12 groups");
        expect(container.textContent).toContain("Reason 12");
    });

    it("says so when there is nothing to decide", async () => {
        page = { ...report, groups: [], decided: [] };
        expect(await render()).toContain("Nothing to decide right now.");
    });

    it("says why there is nothing to show when no campaign has an audience", async () => {
        page = { gateOn: false, audiences: [], verdicts: [], groups: [], decided: [], notReady: [], sample: [] };
        expect(await render()).toContain("No leads to check yet.");
    });

    it("shows an error with a way to try again instead of empty counts when the report does not load", async () => {
        fetchMock.mockImplementationOnce(() => json(500, { error: "x" }));
        const text = await render();
        expect(container.querySelector('[role="alert"]')).not.toBeNull();
        expect(text).not.toContain("No leads to check yet.");
        expect(text).not.toContain("Nothing is blocked");
        await click("Try again");
        expect(container.textContent).toContain("Test run. Nothing is blocked.");
    });
});
