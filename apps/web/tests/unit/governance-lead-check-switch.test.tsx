// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { MessageCheckReport } from "@/app/(dashboard)/settings/governance/MessageCheckReport";
import GovernancePage from "@/app/(dashboard)/settings/governance/page";

let container: HTMLDivElement;
let root: Root;
const fetchMock = vi.fn();
const none = { COLD: 0, WARM: 0, HOT: 0 };
const preview = { rulesOn: false, now: none, then: none, moveCount: 0, moves: [], unknownOrigin: 0 };
const noChecks = { checksOn: false, ready: true, checked: 0, held: 0, reasons: [], samples: [] };
const answerFor = (url: string) => url.endsWith("/lead-stages/preview") ? preview : url.endsWith("/message-checks/report") ? noChecks : { maxDailyActions: 100 };

beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset().mockImplementation((url: string) => Promise.resolve(new Response(JSON.stringify(answerFor(url)), { status: 200 })));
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

it("has the message check switch with its report, off until someone turns it on, and reads the report again once saved", async () => {
    const reportReads = () => fetchMock.mock.calls.filter(([url]) => url.endsWith("/message-checks/report")).length;
    await act(async () => { root.render(<SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}><GovernancePage /></SWRConfig>); await new Promise((r) => setTimeout(r, 0)); });
    await act(async () => new Promise((r) => setTimeout(r, 0)));
    const box = container.querySelector<HTMLInputElement>('input[aria-label="Check every AI message before it goes out"]')!;
    expect(box.checked).toBe(false);
    expect(container.textContent).toContain("Off by default: messages are checked, but none are held.");
    expect(container.textContent).toContain("No AI message was checked in the last 30 days.");
    expect(reportReads()).toBe(1);
    await act(async () => box.click());
    await act(async () => { [...container.querySelectorAll("button")].find((b) => b.textContent === "Apply Governance Policy")!.click(); });
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === "PUT")!;
    expect(JSON.parse(put[1].body)).toEqual({ checksMessages: true });
    await vi.waitFor(() => expect(reportReads()).toBe(2));
});

describe("the message check report", () => {
    const report = {
        checksOn: false, ready: true, checked: 1200, held: 31,
        reasons: [{ reason: "READS_AS_PITCH", count: 20 }, { reason: "MADE_UP_NUMBER", count: 12 }, { reason: "NO_ANSWER", count: 4 }],
        samples: [
            { leadId: "lead-1", name: "Ravi Kumar", channel: "EMAIL", subject: "Quick idea", text: "Hi Ravi, buy now", reasons: ["READS_AS_PITCH", "MADE_UP_NUMBER"], at: "2026-12-20T10:00:00.000Z" },
            { leadId: null, name: null, channel: "LINKEDIN", subject: null, text: "Can we meet?", reasons: ["ASKS_TOO_MUCH"], at: "2026-12-19T10:00:00.000Z" },
        ],
    };
    const render = async (body: unknown, status = 200) => {
        fetchMock.mockImplementation(() => Promise.resolve(new Response(JSON.stringify(body), { status })));
        await act(async () => root.render(<SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0, shouldRetryOnError: false }}><MessageCheckReport /></SWRConfig>));
        await act(async () => new Promise((r) => setTimeout(r, 0)));
        return container.textContent ?? "";
    };

    it("says how many messages would have been held, why, and shows the newest", async () => {
        const text = await render(report);
        expect(container.querySelector('section[aria-label="AI message checks, last 30 days"]')).not.toBeNull();
        expect(text).toContain("31 of 1,200 AI messages would have been held in the last 30 days.");
        expect([...container.querySelectorAll("li")].map((item) => item.textContent)).toEqual(["Reads as a sales pitch: 20", "Number or link we do not have on file: 12", "The second check did not answer: 4"]);
        const rows = [...container.querySelectorAll("tbody tr")].map((row) => [...row.children].map((cell) => [...cell.querySelectorAll("p")].map((line) => line.textContent).join("|") || cell.textContent));
        expect(rows).toEqual([
            ["Ravi Kumar", "Email|Quick idea|Hi Ravi, buy now", "Reads as a sales pitch, Number or link we do not have on file"],
            ["Name unknown", "LinkedIn|Can we meet?", "Asks too much"],
        ]);
        expect([...container.querySelectorAll("a")].map((link) => link.getAttribute("href"))).toEqual(["/leads/lead-1"]);
        expect(text).not.toContain("not set up");
        // The list scrolls, so the keyboard must reach it.
        expect(container.querySelector('[role="region"][aria-label="Newest messages that did not pass"]')?.getAttribute("tabindex")).toBe("0");
    });

    it("says how many failed once the switch is on, also for a single message", async () => {
        const text = await render({ ...report, checksOn: true, checked: 1, held: 1 });
        expect(text).toContain("1 of 1 AI message did not pass the check in the last 30 days.");
    });

    it.each([[false, "If you turn this on, every"], [true, "Every"]])("says when the second check is not set up, and that all messages wait then, switch on: %s", async (checksOn, every) => {
        expect(await render({ ...noChecks, ready: false, checksOn })).toBe(
            `The second AI check is not set up on this server. Messages are only checked for placeholders, length and made-up numbers. ${every} AI message will wait in Approvals until it is set up.No AI message was checked in the last 30 days.`);
    });

    it("says when it did not load, and loads again on request", async () => {
        expect(await render({ error: "no" }, 500)).toContain("The report did not load.");
        fetchMock.mockImplementation(() => Promise.resolve(new Response(JSON.stringify(report))));
        await act(async () => container.querySelector("button")!.click());
        await vi.waitFor(() => expect(container.textContent).toContain("31 of 1,200 AI messages"));
    });
});
