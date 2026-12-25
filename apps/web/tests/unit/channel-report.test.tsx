// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ChannelsPage from "../../src/app/(dashboard)/analytics/channels/page";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Numbers = Record<string, unknown>;
const numbers = (over: Numbers = {}) => ({ leads: 0, contacted: 0, replied: 0, meetings: 0, won: 0, dealValue: 0, orderRevenue: [], rates: null, ...over });
const inr = (amount: number) => ({ currency: "INR", amount });

const REPORT = {
    period: { from: "2026-12-20T18:30:00.000Z", to: "2026-12-24T08:45:00.000Z" },
    previousPeriod: { from: "2026-12-13T18:30:00.000Z", to: "2026-12-17T08:45:00.000Z" },
    channels: [
        {
            key: "landing_pages", label: "Landing pages",
            current: numbers({ leads: 40, contacted: 30, replied: 10, meetings: 4, won: 2, dealValue: 1500, orderRevenue: [inr(75_000), { currency: "USD", amount: 2_000 }], rates: { contacted: 75, replied: 25, meetings: 10, won: 5 } }),
            previous: numbers({ leads: 25, contacted: 25, replied: 12, meetings: 4, won: 1, dealValue: 900, orderRevenue: [inr(30_000)] }),
        },
        { key: "whatsapp", label: "WhatsApp", current: numbers({ leads: 5, replied: 5, won: 1 }), previous: numbers({ leads: 8 }) },
        { key: "netjana", label: "NetJana", current: numbers(), previous: numbers({ leads: 3 }) },
        { key: "checkout", label: "Checkout", current: numbers(), previous: numbers() },
    ],
    totals: {
        current: numbers({ leads: 45, contacted: 30, replied: 15, meetings: 4, won: 3, dealValue: 1500, orderRevenue: [inr(75_000), { currency: "USD", amount: 2_000 }], rates: { contacted: 66.7, replied: 33.3, meetings: 8.9, won: 6.7 } }),
        previous: numbers({ leads: 36, contacted: 25, replied: 12, meetings: 4, won: 1, dealValue: 900, orderRevenue: [inr(30_000)] }),
    },
    undatedWins: { current: 2, previous: 0 },
    otherOrderRevenue: { current: [inr(15_000)], previous: [] },
};

// Ad spend is its own section with its own request (ad-spend.test.tsx). Here it always fails, and the page has to work.
const stubReport = (answer: (url: string) => unknown) =>
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (url.includes("/ad-spend") ? { ok: false, status: 404, json: async () => ({ error: "Not Found" }) } : answer(url)) as Response));

let container: HTMLDivElement;
let root: Root;
let fetched: string[];
const page = (query: Record<string, string | string[]> = {}) => ChannelsPage({ searchParams: Promise.resolve(query) });

const show = async (status = 200, body: unknown = REPORT, query: Record<string, string | string[]> = {}) => {
    fetched = [];
    stubReport((url) => { fetched.push(url); return { ok: status === 200, status, json: async () => body }; });
    await act(async () => { root.render(await page(query)); });
    await act(async () => { await Promise.resolve(); });
    return container.textContent ?? "";
};
const cells = (label: string) => {
    const row = Array.from(container.querySelectorAll("tr")).find((tr) => tr.querySelector("th[scope=row]")?.textContent?.includes(label));
    return row ? Array.from(row.children).map((cell) => cell.textContent) : null;
};

beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
});
afterEach(async () => {
    await act(async () => { root.unmount(); });
    container.remove();
    vi.unstubAllGlobals();
});

describe("Channels page", () => {
    it("leaves the tabs to the dashboard shell, and says which dates are compared", async () => {
        const text = await show();
        expect(container.querySelector('a[href^="/analytics/"]')).toBeNull();
        expect(text).toContain("21 Dec to 24 Dec, 2:15 pm, compared with 14 Dec to 17 Dec, 2:15 pm");
    });

    it("keeps the channel table when ad spend can't load, with a Retry for ad spend alone", async () => {
        await show();
        await act(async () => { await Promise.resolve(); });
        expect(cells("Landing pages")).not.toBeNull();
        expect(container.querySelector("[role=alert]")!.textContent).toBe("Could not load ad spend.This is usually temporary.Retry");
    });

    it("asks for ad spend for the dates of the table", async () => {
        await show();
        const url = vi.mocked(fetch).mock.calls.map(([url]) => String(url)).find((url) => url.includes("/ad-spend"))!;
        expect(Object.fromEntries(new URLSearchParams(url.split("?")[1]))).toEqual(REPORT.period);
    });

    it("shows each number beside the one before, with rates once there are 20 leads", async () => {
        await show();
        expect(cells("Landing pages")).toEqual([
            "Landing pages",
            "40up from 25",
            "3075%up from 25",
            "1025%down from 12",
            "410%same as before",
            "25%up from 1",
            "1,500up from 900",
            "750 INRup from 300 INR20 USDup from 0 USD",
        ]);
    });

    it("gives counts only, and says why, under 20 leads", async () => {
        await show();
        const row = cells("WhatsApp")!;
        expect(row[0]).toBe("WhatsAppNot enough data for a rate");
        expect(row.join(" ")).not.toContain("%");
        // One win, with no value typed in: that is missing, not zero.
        expect(row[6]).toBe("Not entered0 before");
    });

    it("lists a channel that had leads only in the period before, and hides one with none in either", async () => {
        await show();
        expect(cells("NetJana")![1]).toBe("0down from 3");
        expect(cells("Checkout")).toBeNull();
        expect(cells("All channels")![1]).toBe("45up from 36");
    });

    it("says what is left out of the table", async () => {
        const text = await show();
        expect(text).toContain("2 of the new leads are marked won with no win date");
        expect(text).toContain("150 INR");
        expect(text).toContain("a new lead's own first message counts as a reply");
        expect(text).toContain("Order revenue is paid checkout orders less refunds");
        expect(text).toContain("A refund lowers the period in which checkout started, not the period of the refund.");
        expect(text).not.toMatch(/\$|undefined|NaN/);
    });

    it("opens on the dates in the link, until another choice is made", async () => {
        const dates = { from: "2026-11-22T18:30:00.000Z", to: "2026-12-20T18:30:00.000Z" };
        const pressed = () => Array.from(container.querySelectorAll('button[aria-pressed="true"]')).map((b) => b.textContent);
        const asked = () => Object.fromEntries(new URLSearchParams(fetched.at(-1)!.split("?")[1]));
        await show(200, REPORT, dates);
        expect(asked()).toEqual(dates);
        expect(pressed()).toEqual([]);
        const choice = Array.from(container.querySelectorAll("button")).find((b) => b.textContent === "Last 30 days")!;
        await act(async () => { choice.click(); });
        expect(asked()).not.toEqual(dates);
        expect(pressed()).toEqual(["Last 30 days"]);
    });

    it("opens on the last 30 days when a link has only half of the dates", async () => {
        await show(200, REPORT, { from: "2026-11-22T18:30:00.000Z" });
        expect(container.querySelector('button[aria-pressed="true"]')?.textContent).toBe("Last 30 days");
        await show(200, REPORT, { from: ["2026-11-22T18:30:00.000Z", "x"], to: "2026-12-20T18:30:00.000Z" });
        expect(container.querySelector('button[aria-pressed="true"]')?.textContent).toBe("Last 30 days");
    });

    it("asks for the chosen dates", async () => {
        await show();
        expect(new URLSearchParams(fetched[0]!.split("?")[1]).get("to")).not.toBeNull();
        const button = Array.from(container.querySelectorAll("button")).find((b) => b.textContent === "This week so far")!;
        await act(async () => { button.click(); });
        expect(fetched).toHaveLength(2);
        expect(fetched[1]).toMatch(/^\/api\/proxy\/analytics\/channels\?from=[^&]+$/);
        expect(button.getAttribute("aria-pressed")).toBe("true");
    });

    it("says when there is nothing to show, and when it could not load", async () => {
        const none = { current: numbers(), previous: numbers() };
        expect(await show(200, { ...REPORT, channels: REPORT.channels.map((c) => ({ ...c, ...none })), totals: none, undatedWins: { current: 0, previous: 0 }, otherOrderRevenue: { current: [], previous: [] } }))
            .toContain("No new leads in either period.");
        expect(container.querySelector('a[href="/leads/import"]')?.textContent).toBe("Import leads");
        expect(container.querySelector("table")).toBeNull();
        await act(async () => { root.unmount(); });
        root = createRoot(container);
        expect(await show(400, { error: "The report covers at most 90 days" })).toContain("The report covers at most 90 days");
        expect(container.querySelector("table")).toBeNull();
    });

    it("ignores a request that was dropped for new dates while its answer was still arriving", async () => {
        let dropFirst: (reason: Error) => void = () => {};
        const answers = [() => new Promise((_, reject) => { dropFirst = reject; }), async () => REPORT];
        stubReport(() => ({ ok: true, status: 200, json: answers.shift() }));
        await act(async () => { root.render(await page()); });
        const lastWeek = Array.from(container.querySelectorAll("button")).find((b) => b.textContent === "Last week")!;
        await act(async () => { lastWeek.click(); });
        await act(async () => { dropFirst(new DOMException("Aborted", "AbortError")); });
        expect(container.textContent).not.toContain("Could not load the channel report");
        expect(cells("Landing pages")).not.toBeNull();
    });

    it("loads the same dates again on Retry", async () => {
        await show(500, { error: "Something went wrong" });
        const retry = Array.from(container.querySelectorAll("button")).find((b) => b.textContent === "Retry")!;
        stubReport(() => ({ ok: true, status: 200, json: async () => REPORT }));
        await act(async () => { retry.click(); });
        await act(async () => { await Promise.resolve(); });
        expect(container.textContent).not.toContain("Something went wrong");
        expect(cells("Landing pages")![1]).toBe("40up from 25");
    });
});
