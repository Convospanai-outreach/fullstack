// Product report: what checkout products brought in during a period, less refunds, with repeat buyers and the refund rate.
// Definitions are in docs/product/METRICS.md. Two queries, counted in Postgres; only the ranking is done here.
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { previousPeriod, type Period } from "./period";
import { rate } from "./rate";

/** With more products than two lists of three, the list is split, so no product is in both. */
const LIST_SIZE = 3;

type Compared = { current: number; previous: number };
/** Amounts are in the currency's smallest unit (paise, cents). */
export type ProductNumbers = { id: string; name: string; revenue: Compared; paidOrders: number };
export type ProductReport = {
    period: Period;
    previousPeriod: Period;
    currencies: Array<{
        currency: string;
        revenue: Compared;
        paidOrders: Compared;
        refunded: Compared;
        /** Best first: every product that sold, or the top three when there are more than six. */
        top: ProductNumbers[];
        /** Lowest first. Empty when `top` already holds them all. */
        bottom: ProductNumbers[];
    }>;
    /** Products with no paid order in the period, in any currency. */
    productsWithoutSales: number;
    buyers: { total: number; repeat: number; ordersWithoutEmail: number };
    /** Of the orders that were paid in the period, those refunded in full too. The rate is null when there are too few. */
    refunds: { refundedOrders: number; ordersPaid: number; rate: number | null };
};

/** What the Growth Pulse needs of the report: the same sales, without counting buyers. `products` is every product the team has. */
export type ProductSales = { period: Period; currencies: ProductReport["currencies"]; products: number };

type ProductRow = {
    id: string;
    name: string;
    currency: string | null;
    revenue: number;
    paidOrders: number;
    refunded: number;
    ordersPaid: number;
    refundedOrders: number;
    previousRevenue: number;
    previousPaidOrders: number;
    previousRefunded: number;
};
type Buyers = ProductReport["buyers"];

// One row per product and currency, and one with no currency for a product without orders. Currencies are saved as typed,
// so "inr" and "INR" are one.
function productRows(teamId: string, period: Period, before: Period) {
    return prisma.$queryRaw<ProductRow[]>(Prisma.sql`
        WITH orders AS (
            SELECT o."productId",
                   upper(o.currency) AS currency,
                   o.status = 'CAPTURED' AS is_paid,
                   o.amount - o."refundedAmount" AS net,
                   o."refundedAmount" AS refunded,
                   o."createdAt" >= ${period.from} AS is_current
            FROM "Order" o
            WHERE o."teamId" = ${teamId} AND o.status IN ('CAPTURED', 'REFUNDED')
              AND ((o."createdAt" >= ${period.from} AND o."createdAt" < ${period.to})
                OR (o."createdAt" >= ${before.from} AND o."createdAt" < ${before.to}))
        )
        SELECT p.id,
               p.name,
               o.currency,
               COALESCE(SUM(o.net) FILTER (WHERE is_current AND is_paid), 0)::float8 AS revenue,
               COUNT(*) FILTER (WHERE is_current AND is_paid)::int AS "paidOrders",
               COALESCE(SUM(o.refunded) FILTER (WHERE is_current), 0)::float8 AS refunded,
               COUNT(*) FILTER (WHERE is_current)::int AS "ordersPaid",
               COUNT(*) FILTER (WHERE is_current AND o.refunded > 0)::int AS "refundedOrders",
               COALESCE(SUM(o.net) FILTER (WHERE NOT is_current AND is_paid), 0)::float8 AS "previousRevenue",
               COUNT(*) FILTER (WHERE NOT is_current AND is_paid)::int AS "previousPaidOrders",
               COALESCE(SUM(o.refunded) FILTER (WHERE NOT is_current), 0)::float8 AS "previousRefunded"
        FROM "Product" p
        LEFT JOIN orders o ON o."productId" = p.id
        WHERE p."teamId" = ${teamId}
        GROUP BY p.id, p.name, o.currency
    `);
}

// People who bought in the period, and how many of them had two or more paid orders by its end, however old.
async function countBuyers(teamId: string, { from, to }: Period) {
    const [buyers] = await prisma.$queryRaw<Buyers[]>(Prisma.sql`
        WITH paid AS (
            SELECT NULLIF(lower(trim(o."customerEmail")), '') AS email, o."createdAt" >= ${from} AS in_period
            FROM "Order" o
            WHERE o."teamId" = ${teamId} AND o.status = 'CAPTURED' AND o."createdAt" < ${to}
        ), buyers AS (
            SELECT COUNT(*) AS orders FROM paid WHERE email IS NOT NULL GROUP BY email HAVING bool_or(in_period)
        )
        SELECT (SELECT COUNT(*) FROM buyers)::int AS total,
               (SELECT COUNT(*) FROM buyers WHERE orders >= 2)::int AS repeat,
               (SELECT COUNT(*) FROM paid WHERE in_period AND email IS NULL)::int AS "ordersWithoutEmail"
    `);
    return buyers!;
}

const sum = (rows: ProductRow[], key: Exclude<keyof ProductRow, "id" | "name" | "currency">) => rows.reduce((total, row) => total + row[key], 0);

function currencyNumbers(currency: string, rows: ProductRow[]): ProductReport["currencies"][number] {
    const ranked = rows
        .filter((row) => row.paidOrders > 0)
        .sort((a, b) => b.revenue - a.revenue || a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
        .map(({ id, name, revenue, previousRevenue, paidOrders }) => ({ id, name, revenue: { current: revenue, previous: previousRevenue }, paidOrders }));
    const isSplit = ranked.length > 2 * LIST_SIZE;
    return {
        currency,
        revenue: { current: sum(rows, "revenue"), previous: sum(rows, "previousRevenue") },
        paidOrders: { current: sum(rows, "paidOrders"), previous: sum(rows, "previousPaidOrders") },
        refunded: { current: sum(rows, "refunded"), previous: sum(rows, "previousRefunded") },
        top: isSplit ? ranked.slice(0, LIST_SIZE) : ranked,
        bottom: isSplit ? ranked.slice(-LIST_SIZE).reverse() : [],
    };
}

/** One entry per currency, most paid orders first. */
function currenciesFrom(rows: ProductRow[]): ProductReport["currencies"] {
    const byCurrency = new Map<string, ProductRow[]>();
    for (const row of rows) if (row.currency !== null) byCurrency.set(row.currency, [...(byCurrency.get(row.currency) ?? []), row]);
    return [...byCurrency]
        .map(([currency, ofCurrency]) => currencyNumbers(currency, ofCurrency))
        .sort((a, b) => b.paidOrders.current - a.paidOrders.current || a.currency.localeCompare(b.currency));
}
const countProducts = (rows: ProductRow[]) => new Set(rows.map((row) => row.id)).size;

export async function getProductSales(teamId: string, period: Period, now: Date): Promise<ProductSales> {
    const rows = await productRows(teamId, period, previousPeriod(period, now));
    return { period, currencies: currenciesFrom(rows), products: countProducts(rows) };
}

export async function getProductReport(teamId: string, period: Period, now: Date): Promise<ProductReport> {
    const before = previousPeriod(period, now);
    const [rows, buyers] = await Promise.all([productRows(teamId, period, before), countBuyers(teamId, period)]);

    const sold = new Set(rows.filter((row) => row.paidOrders > 0).map((row) => row.id));
    const [ordersPaid, refundedOrders] = [sum(rows, "ordersPaid"), sum(rows, "refundedOrders")];
    return {
        period,
        previousPeriod: before,
        currencies: currenciesFrom(rows),
        productsWithoutSales: countProducts(rows) - sold.size,
        buyers,
        refunds: { refundedOrders, ordersPaid, rate: rate(refundedOrders, ordersPaid) },
    };
}
