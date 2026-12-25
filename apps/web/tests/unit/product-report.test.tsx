// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ProductsPage from "../../src/app/(dashboard)/analytics/products/page";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const compared = (current: number, previous: number) => ({ current, previous });
const product = (name: string, current: number, previous: number, paidOrders: number) => ({ id: name, name, revenue: compared(current, previous), paidOrders });
const INR = {
    currency: "INR", revenue: compared(230_700, 36_100), paidOrders: compared(1_205, 3), refunded: compared(210_000, 0),
    top: [product("Course", 210_700, 31_100, 1_200), product("Guide", 20_000, 0, 1)], bottom: [],
};
const REPORT = {
    period: { from: "2026-12-20T18:30:00.000Z", to: "2026-12-24T08:45:00.000Z" },
    previousPeriod: { from: "2026-12-13T18:30:00.000Z", to: "2026-12-17T08:45:00.000Z" },
    currencies: [
        INR,
        { currency: "USD", revenue: compared(3_000, 3_000), paidOrders: compared(1, 1), refunded: compared(0, 0), top: [product("Course", 3_000, 3_000, 1)], bottom: [] },
        { currency: "EUR", revenue: compared(0, 6_000), paidOrders: compared(0, 1), refunded: compared(0, 0), top: [], bottom: [] },
    ],
    productsWithoutSales: 2,
    buyers: { total: 40, repeat: 16, ordersWithoutEmail: 3 },
    refunds: { refundedOrders: 3, ordersPaid: 20, rate: 15 },
};
const NOTHING = { ...REPORT, currencies: [], productsWithoutSales: 0, buyers: { total: 0, repeat: 0, ordersWithoutEmail: 0 }, refunds: { refundedOrders: 0, ordersPaid: 0, rate: null } };

let container: HTMLDivElement;
let root: Root;
let fetched: string[];
const page = (query: Record<string, string | string[]> = {}) => ProductsPage({ searchParams: Promise.resolve(query) });

const show = async (status = 200, body: unknown = REPORT, query: Record<string, string | string[]> = {}) => {
    fetched = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => { fetched.push(url); return { ok: status === 200, status, json: async () => body } as Response; }));
    await act(async () => { root.render(await page(query)); });
    await act(async () => { await Promise.resolve(); });
    return container.textContent ?? "";
};
const section = (title: string) => Array.from(container.querySelectorAll("section")).find((el) => el.querySelector("h2")?.textContent === title);
const rows = (el: Element | undefined) => Array.from(el?.querySelectorAll("tbody tr") ?? []).map((tr) => Array.from(tr.children).map((cell) => cell.textContent));
const facts = (el: Element | undefined) => Array.from(el?.querySelectorAll("dl > div") ?? []).map((div) => Array.from(div.children).map((part) => part.textContent));
const button = (label: string) => Array.from(container.querySelectorAll("button")).find((b) => b.textContent === label)!;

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

describe("Products page", () => {
    it("says which dates are compared, and leaves the tabs to the dashboard shell", async () => {
        const text = await show();
        expect(text).toContain("21 Dec to 24 Dec, 2:15 pm, compared with 14 Dec to 17 Dec, 2:15 pm. India time.");
        expect(container.querySelector('a[href^="/analytics/"]')).toBeNull();
        expect(text).not.toMatch(/undefined|NaN|\$/);
    });

    it("shows each currency on its own, each number beside the one before", async () => {
        await show();
        expect(facts(section("Sales in INR"))).toEqual([
            ["Net revenue", "2,307 INR", "Up from 361 INR"],
            ["Paid orders", "1,205", "Up from 3"],
            ["Refunded", "2,100 INR", "Up from 0 INR"],
        ]);
        expect(facts(section("Sales in USD"))).toEqual([["Net revenue", "30 USD", "Same as before"], ["Paid orders", "1", "Same as before"], ["Refunded", "0 USD", "Same as before"]]);
    });

    it("lists every product that sold in one table while there are six or fewer", async () => {
        await show();
        const inr = section("Sales in INR")!;
        expect(Array.from(inr.querySelectorAll("h3")).map((h) => h.textContent)).toEqual(["Products that sold"]);
        expect(rows(inr)).toEqual([["Course", "1,200", "2,107 INRup from 311 INR"], ["Guide", "1", "200 INRup from 0 INR"]]);
    });

    it("shows the top and bottom three when more products sold", async () => {
        const bottom = [product("Low", 100, 500, 1), product("Lower", 200, 100, 1), product("Low-ish", 300, 300, 2)];
        await show(200, { ...REPORT, currencies: [{ ...INR, top: [...INR.top, product("Pack", 10_000, 0, 1)], bottom }] });
        const inr = section("Sales in INR")!;
        expect(Array.from(inr.querySelectorAll("h3")).map((h) => h.textContent)).toEqual(["Top three", "Bottom three"]);
        const [top, low] = Array.from(inr.querySelectorAll("table"));
        expect(rows(top).map(([name]) => name)).toEqual(["Course", "Guide", "Pack"]);
        expect(rows(low)).toEqual([["Low", "1", "1 INRdown from 5 INR"], ["Lower", "1", "2 INRup from 1 INR"], ["Low-ish", "2", "3 INRsame as before"]]);
        expect(inr.textContent).toContain("Lowest first, of the products with at least one paid order.");
    });

    it("says so when a currency sold only in the period before, instead of an empty table", async () => {
        await show();
        const eur = section("Sales in EUR")!;
        expect(eur.querySelector("table")).toBeNull();
        expect(eur.textContent).toContain("No product has a paid order in EUR in this period.");
    });

    it("shows repeat buyers and the refund rate, and counts what they leave out", async () => {
        const text = await show();
        expect(facts(section("Buyers and refunds"))).toEqual([
            ["Repeat buyers", "16", "Of 40 people who bought in this period"],
            ["Refund rate", "15%", "3 of 20 orders that were paid have a refund"],
        ]);
        expect(text).toContain("3 paid orders have no email, so their buyers are not counted.");
        expect(text).toContain("2 products have no paid order in this period.");
    });

    it("gives counts and no percentage below 20 orders", async () => {
        const text = await show(200, { ...REPORT, productsWithoutSales: 1, buyers: { total: 1, repeat: 0, ordersWithoutEmail: 1 }, refunds: { refundedOrders: 1, ordersPaid: 1, rate: null } });
        expect(facts(section("Buyers and refunds"))).toEqual([
            ["Repeat buyers", "0", "Of 1 person who bought in this period"],
            ["Refund rate", "Not enough data for a rate", "1 of 1 order that was paid has a refund"],
        ]);
        expect(text).toContain("1 paid order has no email, so its buyer is not counted.");
        expect(text).toContain("1 product has no paid order in this period.");
        expect(text).not.toContain("%");
    });

    it("says so when nobody can be counted and no order was paid in this period", async () => {
        await show(200, { ...REPORT, currencies: [REPORT.currencies[2]], buyers: NOTHING.buyers, refunds: NOTHING.refunds });
        expect(facts(section("Buyers and refunds"))).toEqual([["Repeat buyers", "No buyers to count"], ["Refund rate", "Not enough data for a rate", "No orders were paid in this period"]]);
    });

    it("says that a refund lowers the period in which checkout started", async () => {
        expect(await show()).toContain("A refund lowers the period in which checkout started, not the period of the refund.");
    });

    it("shows an empty state with one link when nothing was paid in either period", async () => {
        const text = await show(200, { ...NOTHING, productsWithoutSales: 4 });
        expect(text).toContain("No paid orders in either period. Products show up here once someone buys one.");
        expect(Array.from(container.querySelectorAll("a")).map((a) => a.getAttribute("href"))).toEqual(["/settings/payments"]);
        expect(container.querySelector("dl, table")).toBeNull();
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

    it("asks for the same dates as Channels", async () => {
        await show();
        expect(fetched[0]).toMatch(/^\/api\/proxy\/analytics\/products\?from=[^&]+&to=[^&]+$/);
        expect(button("Last 30 days").getAttribute("aria-pressed")).toBe("true");
        expect(button("Last 30 days").closest('[role="group"]')?.getAttribute("aria-label")).toBe("Time window");
        await act(async () => { button("This week so far").click(); });
        expect(fetched[1]).toMatch(/^\/api\/proxy\/analytics\/products\?from=[^&]+$/);
        expect(button("This week so far").getAttribute("aria-pressed")).toBe("true");
    });

    it.each([
        ["the API that does not have it yet", 404, { error: "Not Found" }, "Could not load the product report"],
        ["a server fault", 500, { error: "Something went wrong" }, "Could not load the product report"],
        ["an answer that is not JSON", 200, null, "Could not load the product report"],
        ["a refused range", 400, { error: "The report covers at most 90 days" }, "The report covers at most 90 days"],
    ])("offers Retry after %s", async (_name, status, body, message) => {
        await show(status, body);
        expect(container.querySelector("[role=alert]")!.textContent).toBe(`${message}This is usually temporary.Retry`);
        expect(container.querySelector("table")).toBeNull();
        vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => REPORT }) as Response));
        await act(async () => { button("Retry").click(); });
        await act(async () => { await Promise.resolve(); });
        expect(container.querySelector("[role=alert]")).toBeNull();
        expect(section("Sales in INR")).toBeDefined();
    });

    it.each(["an answer", "an error"])("ignores %s that arrives for dates no longer chosen", async (kind) => {
        let finishFirst: (value: unknown) => void = () => {};
        const answers: Array<() => Promise<unknown>> = [() => new Promise((resolve) => { finishFirst = resolve; }), async () => REPORT];
        const status = kind === "an error" ? 500 : 200;
        let calls = 0;
        vi.stubGlobal("fetch", vi.fn(async () => { const first = calls++ === 0; return { ok: !first || status === 200, status: first ? status : 200, json: answers.shift() } as unknown as Response; }));
        await act(async () => { root.render(await page()); });
        await act(async () => { button("Last week").click(); });
        await act(async () => { await Promise.resolve(); });
        await act(async () => { finishFirst({ ...REPORT, currencies: [], error: "Old" }); });
        expect(container.querySelector("[role=alert]")).toBeNull();
        expect(section("Sales in INR")).toBeDefined();
    });

    it("shows no error for a request that was cancelled before any answer", async () => {
        let cancelFirst: (reason: Error) => void = () => {};
        let calls = 0;
        vi.stubGlobal("fetch", vi.fn(() => (calls++ === 0
            ? new Promise((_, reject) => { cancelFirst = reject; })
            : Promise.resolve({ ok: true, status: 200, json: async () => REPORT }))));
        await act(async () => { root.render(await page()); });
        await act(async () => { button("Last week").click(); });
        await act(async () => { cancelFirst(new DOMException("Aborted", "AbortError")); });
        expect(container.querySelector("[role=alert]")).toBeNull();
        expect(section("Sales in INR")).toBeDefined();
    });

    it("shows a loading block until the answer is there", async () => {
        vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
        await act(async () => { root.render(await page()); });
        expect(container.querySelector("[role=status]")!.textContent).toBe("Loading the product report");
        expect(container.querySelector("[role=alert], table, dl")).toBeNull();
    });
});
