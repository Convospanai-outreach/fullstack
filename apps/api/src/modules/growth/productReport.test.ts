import { beforeEach, describe, expect, it, vi } from "vitest";

const { queryRaw } = vi.hoisted(() => ({ queryRaw: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { $queryRaw: queryRaw } }));

import { getProductReport, getProductSales } from "./productReport";

const FROM = new Date("2026-12-01T00:00:00.000Z");
const TO = new Date("2026-12-08T00:00:00.000Z");
const row = (id: string, revenue: number, over: Record<string, unknown> = {}) => ({
    id, name: `Product ${id}`, currency: "INR", revenue, paidOrders: 1, refunded: 0, ordersPaid: 1, refundedOrders: 0,
    previousRevenue: 0, previousPaidOrders: 0, previousRefunded: 0, ...over,
});
const unsold = (id: string) => row(id, 0, { currency: null, paidOrders: 0, ordersPaid: 0 });

describe("getProductReport", () => {
    let rows: ReturnType<typeof row>[];
    const report = () => getProductReport("team-1", { from: FROM, to: TO }, TO);
    const lists = async () => (await report()).currencies.map(({ currency, top, bottom }) => [currency, top.map((p) => p.id), bottom.map((p) => p.id)]);
    beforeEach(() => {
        rows = [];
        queryRaw.mockReset().mockImplementation(async (sql: { sql: string }) => (sql.sql.includes('FROM "Product"') ? rows : [{ total: 0, repeat: 0, ordersWithoutEmail: 0 }]));
    });

    it("shows one list with every product while six or fewer sold", async () => {
        rows = [row("a", 100), row("b", 600), row("c", 300), row("d", 200), row("e", 500), row("f", 400), unsold("g")];
        expect(await lists()).toEqual([["INR", ["b", "e", "f", "c", "d", "a"], []]]);
    });

    it("splits seven into a top and a bottom three, lowest first, with no product in both", async () => {
        rows = [row("a", 100), row("b", 600), row("c", 300), row("d", 200), row("e", 500), row("f", 400), row("g", 700), unsold("h")];
        expect(await lists()).toEqual([["INR", ["g", "b", "e"], ["a", "d", "c"]]]);
    });

    it("counts products per currency for that rule, and never puts two currencies in one list", async () => {
        rows = [...["a", "b", "c", "d", "e"].map((id, i) => row(id, 100 + i)), row("a", 9_000, { currency: "USD" }), row("x", 50, { currency: "USD" })];
        expect(await lists()).toEqual([["INR", ["e", "d", "c", "b", "a"], []], ["USD", ["a", "x"], []]]);
    });

    it("orders equal amounts by name, so the lists don't change between two loads", async () => {
        rows = ["g", "c", "a", "f", "e", "b", "d"].map((id) => row(id, 100));
        expect(await lists()).toEqual([["INR", ["a", "b", "c"], ["g", "f", "e"]]]);
        rows.reverse();
        expect(await lists()).toEqual([["INR", ["a", "b", "c"], ["g", "f", "e"]]]);
    });

    it("gives a refund rate from 20 orders that were paid, and only the counts below that", async () => {
        rows = [row("a", 100, { ordersPaid: 10, refundedOrders: 2 }), row("b", 100, { currency: "USD", ordersPaid: 9, refundedOrders: 1 })];
        expect((await report()).refunds).toEqual({ refundedOrders: 3, ordersPaid: 19, rate: null });
        rows.push(row("c", 100));
        expect((await report()).refunds).toEqual({ refundedOrders: 3, ordersPaid: 20, rate: 15 });
    });

    it("gives the Growth Pulse the same sales with one question, and how many products there are", async () => {
        rows = [...["a", "b", "c", "d", "e", "f", "g"].map((id, i) => row(id, 100 * (i + 1))), row("a", 50, { currency: "USD" }), unsold("h")];
        const sales = await getProductSales("team-1", { from: FROM, to: TO }, TO);
        expect(queryRaw).toHaveBeenCalledTimes(1);
        expect(sales).toEqual({ period: { from: FROM, to: TO }, currencies: (await report()).currencies, products: 8 });
    });

    it("asks two questions, with the team and the dates as parameters", async () => {
        await report();
        expect(queryRaw).toHaveBeenCalledTimes(2);
        for (const [query] of queryRaw.mock.calls) {
            expect(query.values).toEqual(expect.arrayContaining(["team-1", FROM, TO]));
            expect(query.sql).not.toContain("team-1");
        }
    });
});
