/**
 * The product report against a real Postgres: what counts, in which currency and period, and who bought twice is all SQL.
 * Same guard as lead-check/leadGate.db.test.ts: it writes rows, so it runs only against a throwaway loopback database.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ProductReport } from "./productReport";

const DISPOSABLE = ["/craftmyfunnel_api_ci", "/cmf_mcp_review"];
const target = (() => { try { return new URL(process.env["DATABASE_URL"] ?? ""); } catch { return null; } })();
const disposable = !!target && ["localhost", "127.0.0.1"].includes(target.hostname) && DISPOSABLE.includes(target.pathname);

// Last week, Monday to Sunday in India: midnight there is 18:30 UTC the day before.
const FROM = new Date("2026-12-13T18:30:00.000Z");
const TO = new Date("2026-12-20T18:30:00.000Z");
const PREVIOUS_FROM = new Date("2026-12-06T18:30:00.000Z");
const NOW = new Date("2026-12-24T06:00:00.000Z");
const JUST_BEFORE = (date: Date) => new Date(date.getTime() - 1);
const DURING = new Date("2026-12-16T06:00:00.000Z");
const BEFORE = new Date("2026-12-09T06:00:00.000Z");
const LONG_AGO = new Date("2026-06-01T06:00:00.000Z");

/*
 * Worked by hand, amounts in the smallest unit. The week shown:
 *                 paid orders                                     net      paid  refunded  ever paid / with a refund
 *   Course INR    1000, 1000 (400 back), "Inr" 500, edge 7        2107     4     400       5 / 2  (one of 900 refunded in full)
 *   Course USD    30                                              30       1     0         1 / 0
 *   Guide  INR    200                                             200      1     0         1 / 0
 *   Gone   INR    only one of 800, refunded in full               -        0     800       1 / 1
 *   Unsold        one PENDING, one FAILED                         -        0     0
 *   Total  INR                                                    2307     5     400 + 900 + 800 = 2100
 *   All: 8 orders were paid, 3 of them have a refund. 2 products (Gone, Unsold) have no paid order.
 * The week before: Course INR 300 + edge 11 = 311 (100 of 400 back), Guide nothing, Gone 50. Total 361, 3 orders,
 * and 100 + 70 refunded (one of Gone, 70, in full). EUR 60.
 *
 * Buyers of the week, from its paid orders (CAPTURED): ann (3, spelled three ways), bob (one now, one long ago), cat (one now, one
 * refunded in full) and dan (one now, one after the week). So 4 buyers, 2 of them repeat. eve's only order was refunded in full.
 */
describe.skipIf(!disposable)("the product report with a real database", () => {
    let prisma: typeof import("@/lib/db")["prisma"];
    let getProductReport: typeof import("./productReport")["getProductReport"];
    const teams: string[] = [];
    let teamB: string;
    let report: ProductReport;
    let ids: Record<"course" | "guide", string>;

    async function newTeam() {
        const id = `products-db-${randomUUID()}`;
        await prisma.team.create({ data: { id, name: "Product report test" } });
        teams.push(id);
        const product = async (name: string) => (await prisma.product.create({ data: { teamId: id, name, priceAmount: 100, currency: "INR" } })).id;
        const order = (productId: string, amount: number, createdAt: Date, customerEmail: string | null, over: Record<string, unknown> = {}) =>
            prisma.order.create({ data: { teamId: id, productId, gateway: "RAZORPAY", amount, currency: "INR", status: "CAPTURED", createdAt, customerEmail, ...over } });
        return { id, product, order };
    }

    beforeAll(async () => {
        ({ prisma } = await import("@/lib/db"));
        ({ getProductReport } = await import("./productReport"));
        const a = await newTeam();
        const course = await a.product("Course");
        const guide = await a.product("Guide");
        const gone = await a.product("Gone");
        const unsold = await a.product("Unsold");
        ids = { course, guide };

        await a.order(course, 1000, FROM, "ann@example.com"); // the first instant of the week
        await a.order(course, 1000, DURING, "  Ann@Example.com ", { refundedAmount: 400 });
        await a.order(course, 500, DURING, "ANN@EXAMPLE.COM", { currency: "Inr" });
        await a.order(course, 7, JUST_BEFORE(TO), "bob@example.com");
        await a.order(course, 900, DURING, "cat@example.com", { status: "REFUNDED", refundedAmount: 900 });
        await a.order(course, 30, DURING, "cat@example.com", { currency: "USD" });
        await a.order(guide, 200, DURING, "dan@example.com");
        await a.order(gone, 800, DURING, "eve@example.com", { status: "REFUNDED", refundedAmount: 800 });
        await a.order(unsold, 5000, DURING, "fay@example.com", { status: "PENDING" });
        await a.order(unsold, 5000, DURING, "fay@example.com", { status: "FAILED" });

        await a.order(course, 11, JUST_BEFORE(FROM), null); // the last instant of the week before
        await a.order(course, 400, BEFORE, null, { refundedAmount: 100 });
        await a.order(gone, 50, PREVIOUS_FROM, null);
        await a.order(gone, 60, BEFORE, null, { currency: "EUR" });
        await a.order(gone, 70, BEFORE, null, { status: "REFUNDED", refundedAmount: 70 });

        await a.order(guide, 9000, LONG_AGO, "bob@example.com");
        await a.order(guide, 9000, JUST_BEFORE(PREVIOUS_FROM), "gil@example.com");
        await a.order(guide, 9000, TO, "dan@example.com");

        const b = await newTeam();
        teamB = b.id;
        const theirs = await b.product("Their product");
        await b.order(theirs, 77, DURING, "ann@example.com", { currency: "EUR" });
        await b.order(theirs, 88, DURING, null, { currency: "EUR", refundedAmount: 8 });
        await b.order(theirs, 88, DURING, "   ", { currency: "EUR" });
        await b.order(theirs, 77, LONG_AGO, "dan@example.com", { currency: "EUR" });

        await (await newTeam()).order(course, 5000, DURING, null); // another team's order is never counted, not even on this team's product

        report = await getProductReport(a.id, { from: FROM, to: TO }, NOW);
    }, 60_000);

    afterAll(async () => {
        if (!prisma) return;
        const where = { teamId: { in: teams } };
        await prisma.order.deleteMany({ where });
        await prisma.product.deleteMany({ where });
        await prisma.team.deleteMany({ where: { id: { in: teams } } });
    }, 60_000);

    it("returns both date ranges it used", () => {
        expect(report.period).toEqual({ from: FROM, to: TO });
        expect(report.previousPeriod).toEqual({ from: PREVIOUS_FROM, to: FROM });
    });

    it("gives the hand-worked numbers per currency, with refunds taken off and no two currencies added", () => {
        expect(report.currencies.map(({ top, bottom, ...numbers }) => numbers)).toEqual([
            { currency: "INR", revenue: { current: 2307, previous: 361 }, paidOrders: { current: 5, previous: 3 }, refunded: { current: 2100, previous: 170 } },
            { currency: "USD", revenue: { current: 30, previous: 0 }, paidOrders: { current: 1, previous: 0 }, refunded: { current: 0, previous: 0 } },
            { currency: "EUR", revenue: { current: 0, previous: 60 }, paidOrders: { current: 0, previous: 1 }, refunded: { current: 0, previous: 0 } },
        ]);
    });

    it("lists the products that sold, each beside the week before in the same currency", () => {
        const [inr, usd, eur] = report.currencies;
        expect(inr!.top).toEqual([
            { id: ids.course, name: "Course", revenue: { current: 2107, previous: 311 }, paidOrders: 4 },
            { id: ids.guide, name: "Guide", revenue: { current: 200, previous: 0 }, paidOrders: 1 },
        ]);
        expect(usd!.top).toEqual([{ id: ids.course, name: "Course", revenue: { current: 30, previous: 0 }, paidOrders: 1 }]);
        expect(eur!.top).toEqual([]);
        expect(report.currencies.map(({ bottom }) => bottom)).toEqual([[], [], []]);
        expect(report.productsWithoutSales).toBe(2);
    });

    it("counts orders with any refund out of all that were paid, those refunded in full too", () => {
        expect(report.refunds).toEqual({ refundedOrders: 3, ordersPaid: 8, rate: null });
    });

    it("counts a person once however the email is typed, and a purchase from long ago but not one refunded in full or made later", () => {
        expect(report.buyers).toEqual({ total: 4, repeat: 2, ordersWithoutEmail: 0 });
    });

    it("shows another team only its own numbers, and counts its paid orders without an email apart", async () => {
        const other = await getProductReport(teamB, { from: FROM, to: TO }, NOW);
        expect(other.currencies.map(({ currency, revenue, paidOrders }) => [currency, revenue.current, paidOrders.current])).toEqual([["EUR", 245, 3]]);
        expect(other.currencies[0]!.top.map(({ name }) => name)).toEqual(["Their product"]);
        expect(other.productsWithoutSales).toBe(0);
        expect(other.buyers).toEqual({ total: 1, repeat: 0, ordersWithoutEmail: 2 });
    });

    it("compares this week so far with the same part of last week", async () => {
        const monday = TO;
        const now = new Date("2026-12-23T06:00:00.000Z");
        const soFar = await getProductReport(teams[0]!, { from: monday, to: now }, now);
        // Last week up to Wednesday 11:30 in India: only the order of its first instant. The ones made at 11:30 sharp are outside.
        expect(soFar.previousPeriod).toEqual({ from: FROM, to: DURING });
        expect(soFar.currencies.map(({ currency, revenue }) => [currency, revenue.current, revenue.previous])).toEqual([["INR", 9000, 1000]]);
    });

    it("answers a team with no products", async () => {
        const empty = await newTeam();
        const none = await getProductReport(empty.id, { from: FROM, to: TO }, NOW);
        expect(none).toMatchObject({ currencies: [], productsWithoutSales: 0, buyers: { total: 0, repeat: 0, ordersWithoutEmail: 0 }, refunds: { refundedOrders: 0, ordersPaid: 0, rate: null } });
    });
});
