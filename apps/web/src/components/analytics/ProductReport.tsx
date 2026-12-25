"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/Skeleton";
import { money } from "@/components/content/ContentRoi";
import { getBrowserApiUrl } from "@/lib/api/browserBase";
import { PeriodPicker } from "./PeriodPicker";
import { changeText, periodQuery, periodText, type LinkedDates, type PeriodKey } from "./channelReportCopy";

// Checkout products in a period, less refunds, against the period before (GET /analytics/products, docs/product/METRICS.md).

type Compared = { current: number; previous: number };
type Product = { id: string; name: string; revenue: Compared; paidOrders: number };
type InCurrency = { currency: string; revenue: Compared; paidOrders: Compared; refunded: Compared; top: Product[]; bottom: Product[] };
type Report = {
    period: { from: string; to: string };
    previousPeriod: { from: string; to: string };
    currencies: InCurrency[];
    productsWithoutSales: number;
    buyers: { total: number; repeat: number; ordersWithoutEmail: number };
    refunds: { refundedOrders: number; ordersPaid: number; rate: number | null };
};

const FAILED = "Could not load the product report";
const shown = (value: number) => value.toLocaleString("en-US");
const amountIn = (currency: string) => (amount: number) => money([{ currency, amount }]);
const change = ({ current, previous }: Compared, format?: (value: number) => string) => {
    const text = changeText(current, previous, format);
    return text[0]!.toUpperCase() + text.slice(1);
};

export function ProductReport({ dates }: { dates: LinkedDates | null }) {
    const [period, setPeriod] = useState<PeriodKey | LinkedDates>(dates ?? "30_days");
    const [report, setReport] = useState<Report | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        setReport(null);
        setError(null);
        const ctrl = new AbortController();
        fetch(getBrowserApiUrl(`/analytics/products?${periodQuery(period, new Date())}`), { signal: ctrl.signal })
            .then(async (res) => {
                const body = await res.json().catch(() => null);
                if (ctrl.signal.aborted) return;
                // A server fault, or an API that does not have this report yet, has no message worth reading. A refused range or role does.
                if (!res.ok || !body) throw new Error((res.status < 500 && res.status !== 404 && body?.error) || FAILED);
                setReport(body);
            })
            .catch((err) => {
                if (!ctrl.signal.aborted) setError(err?.message || FAILED);
            });
        return () => ctrl.abort();
    }, [period, attempt]);

    return (
        <>
            <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
                <div>
                    <h1 className="text-[40px] leading-[1.15] font-medium text-foreground mb-1">Products</h1>
                    <p className="text-muted-foreground max-w-xl">See which products bring in money, who buys again, and how much is refunded.</p>
                    <p role="status" className="sr-only">{error ? "" : report ? "The product report has loaded" : "Loading the product report"}</p>
                </div>
                <PeriodPicker period={period} onChange={setPeriod} />
            </div>

            {error ? (
                <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
                    <p className="text-destructive">{error}</p>
                    <p className="text-muted-foreground">This is usually temporary.</p>
                    <Button size="sm" variant="outline" onClick={() => setAttempt(attempt + 1)}>Retry</Button>
                </div>
            ) : report ? <Results report={report} /> : (
                <div aria-hidden="true" className="space-y-6">
                    <Skeleton className="h-80" />
                    <Skeleton className="h-40" />
                </div>
            )}
        </>
    );
}

function Results({ report: { period, previousPeriod, currencies, productsWithoutSales, buyers, refunds } }: { report: Report }) {
    return (
        <>
            <p className="text-sm text-muted-foreground">{periodText(period)}, compared with {periodText(previousPeriod)}. India time.</p>

            {currencies.length === 0 ? (
                <p className="rounded-lg border border-dashed border-border px-4 py-5 text-sm text-muted-foreground">
                    No paid orders in either period. Products show up here once someone buys one.{" "}
                    <Link href="/settings/payments" className="text-primary hover:underline">Open payments</Link>
                </p>
            ) : (
                <>
                    {currencies.map((item) => <Sales key={item.currency} {...item} />)}

                    <Panel title="Buyers and refunds">
                        <dl className="grid gap-4 sm:grid-cols-2">
                            <Fact label="Repeat buyers" value={buyers.total === 0 ? null : shown(buyers.repeat)} missing="No buyers to count">
                                {buyers.total > 0 && `Of ${shown(buyers.total)} ${buyers.total === 1 ? "person" : "people"} who bought in this period`}
                            </Fact>
                            <Fact label="Refund rate" value={refunds.rate === null ? null : `${refunds.rate}%`} missing="Not enough data for a rate">
                                {refunds.ordersPaid === 0 ? "No orders were paid in this period"
                                    : `${shown(refunds.refundedOrders)} of ${shown(refunds.ordersPaid)} ${refunds.ordersPaid === 1 ? "order that was" : "orders that were"} paid ${refunds.refundedOrders === 1 ? "has" : "have"} a refund`}
                            </Fact>
                        </dl>
                        {buyers.ordersWithoutEmail > 0 && (
                            <p>
                                {buyers.ordersWithoutEmail === 1 ? "1 paid order has no email, so its buyer is not counted."
                                    : `${shown(buyers.ordersWithoutEmail)} paid orders have no email, so their buyers are not counted.`}
                            </p>
                        )}
                        {productsWithoutSales > 0 && (
                            <p>{shown(productsWithoutSales)} {productsWithoutSales === 1 ? "product has" : "products have"} no paid order in this period.</p>
                        )}
                    </Panel>

                    <Panel title="How these are counted">
                        <ul className="list-disc space-y-2 pl-5">
                            <li>Net revenue is paid checkout orders less refunds. Each currency is shown on its own and never converted.</li>
                            <li>Orders are dated by when checkout started. A refund lowers the period in which checkout started, not the period of the refund.</li>
                            <li>An order refunded in full is no longer a paid order. It still counts in Refunded and in the refund rate.</li>
                            <li>A repeat buyer has two or more paid orders by the end of the period, for any product, with the same email.</li>
                        </ul>
                    </Panel>
                </>
            )}
        </>
    );
}

function Sales({ currency, revenue, paidOrders, refunded, top, bottom }: InCurrency) {
    const amount = amountIn(currency);
    return (
        <Panel title={`Sales in ${currency}`}>
            <dl className="grid gap-4 sm:grid-cols-3">
                <Fact label="Net revenue" value={amount(revenue.current)}>{change(revenue, amount)}</Fact>
                <Fact label="Paid orders" value={shown(paidOrders.current)}>{change(paidOrders)}</Fact>
                <Fact label="Refunded" value={amount(refunded.current)}>{change(refunded, amount)}</Fact>
            </dl>
            {top.length === 0 ? <p>No product has a paid order in {currency} in this period.</p>
                : bottom.length === 0 ? <Products title="Products that sold" currency={currency} products={top} />
                : (
                    <div className="grid gap-6 lg:grid-cols-2">
                        <Products title="Top three" note="By net revenue." currency={currency} products={top} />
                        <Products title="Bottom three" note="Lowest first, of the products with at least one paid order." currency={currency} products={bottom} />
                    </div>
                )}
        </Panel>
    );
}

function Products({ title, note, currency, products }: { title: string; note?: string; currency: string; products: Product[] }) {
    const id = useId();
    const amount = amountIn(currency);
    return (
        <div className="min-w-0">
            <h3 id={id} className="font-medium text-foreground">{title}</h3>
            {note && <p className="text-xs">{note}</p>}
            <table aria-labelledby={id} className="mt-3 w-full max-w-2xl border-collapse text-left">
                <thead>
                    <tr className="text-xs">
                        <th scope="col" className="pb-2 align-bottom font-medium">Product</th>
                        <th scope="col" className="pb-2 pl-4 text-right align-bottom font-medium sm:whitespace-nowrap">Paid orders</th>
                        <th scope="col" className="pb-2 pl-4 text-right align-bottom font-medium">Net revenue</th>
                    </tr>
                </thead>
                <tbody>
                    {products.map(({ id: productId, name, revenue, paidOrders }) => (
                        <tr key={productId} className="border-t border-border align-top">
                            <th scope="row" className="min-w-28 py-2.5 font-medium text-foreground [overflow-wrap:anywhere]">{name}</th>
                            <td className="py-2.5 pl-4 text-right tabular-nums text-foreground">{shown(paidOrders)}</td>
                            <td className="py-2.5 pl-4 text-right tabular-nums text-foreground">
                                <span className="whitespace-nowrap">{amount(revenue.current)}</span>
                                <span className="block text-xs text-muted-foreground sm:whitespace-nowrap">{changeText(revenue.current, revenue.previous, amount)}</span>
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
    const id = useId();
    return (
        <section aria-labelledby={id} className="space-y-5 rounded-lg border border-border bg-card p-5 text-sm text-muted-foreground">
            <h2 id={id} className="text-sm font-medium text-foreground">{title}</h2>
            {children}
        </section>
    );
}

function Fact({ label, value, missing, children }: { label: string; value: string | null; missing?: string; children: ReactNode }) {
    return (
        <div>
            <dt>{label}</dt>
            <dd className={value === null ? "mt-1 leading-8" : "mt-1 text-2xl font-medium tabular-nums text-foreground"}>{value ?? missing}</dd>
            {children && <dd className="text-xs tabular-nums">{children}</dd>}
        </div>
    );
}
