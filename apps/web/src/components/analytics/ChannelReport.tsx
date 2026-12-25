"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { CalendarCheck, MessageSquareReply, Trophy, Users } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { StatCard } from "@/components/dashboard/StatCard";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/Skeleton";
import { money } from "@/components/content/ContentRoi";
import { getBrowserApiUrl } from "@/lib/api/browserBase";
import { AdSpend } from "./AdSpend";
import { PERIODS, changeText, periodQuery, periodText, type PeriodKey } from "./channelReportCopy";

// New leads by channel, against the period before (GET /analytics/channels, docs/product/METRICS.md).

type Money = { currency: string; amount: number };
type Reached = "contacted" | "replied" | "meetings" | "won";
type Numbers = Record<Reached | "leads" | "dealValue", number> & { orderRevenue: Money[]; rates: Record<Reached, number> | null };
type Compared<T> = { current: T; previous: T };
type Report = {
    period: { from: string; to: string };
    previousPeriod: { from: string; to: string };
    channels: Array<{ key: string; label: string } & Compared<Numbers>>;
    totals: Compared<Numbers>;
    undatedWins: Compared<number>;
    otherOrderRevenue: Compared<Money[]>;
};

const REACHED: Array<{ key: Reached; label: string }> = [
    { key: "contacted", label: "Contacted" },
    { key: "replied", label: "Replied" },
    { key: "meetings", label: "Meeting booked" },
    { key: "won", label: "Won" },
];

// On a phone the table scrolls sideways, so the channel name stays in view.
const CHANNEL_COLUMN = "min-w-[130px] pr-4 max-md:sticky max-md:left-0 max-md:bg-card md:min-w-[165px]";

const hasAnything = ({ leads, orderRevenue }: Numbers) => leads > 0 || orderRevenue.length > 0;

export function ChannelReport() {
    const [period, setPeriod] = useState<PeriodKey>("30_days");
    const [report, setReport] = useState<Report | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        setReport(null);
        setError(null);
        const ctrl = new AbortController();
        fetch(getBrowserApiUrl(`/analytics/channels?${periodQuery(period, new Date())}`), { signal: ctrl.signal })
            .then(async (res) => {
                const body = await res.json().catch(() => null);
                if (ctrl.signal.aborted) return;
                if (!res.ok || !body) throw new Error(body?.error || `Could not load the channel report (HTTP ${res.status})`);
                setReport(body);
            })
            .catch((err) => {
                if (!ctrl.signal.aborted) setError(err?.message || "Could not load the channel report");
            });
        return () => ctrl.abort();
    }, [period, attempt]);

    return (
        <>
            <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
                <div>
                    <h1 className="text-[40px] leading-[1.15] font-medium text-foreground mb-1">Channels</h1>
                    <p className="text-muted-foreground max-w-xl">See where new leads come from, and how far the leads from each channel get.</p>
                </div>
                <div className="inline-flex flex-wrap items-center gap-[3px] self-start rounded-lg border border-border bg-card p-[3px] md:self-auto">
                    {PERIODS.map(({ key, label }) => (
                        <Button
                            key={key}
                            size="sm"
                            variant={period === key ? "default" : "ghost"}
                            className={period === key ? "" : "text-muted-foreground"}
                            aria-pressed={period === key}
                            onClick={() => setPeriod(key)}
                        >
                            {label}
                        </Button>
                    ))}
                </div>
            </div>

            {error ? (
                <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
                    <p className="text-destructive">{error}</p>
                    <p className="text-muted-foreground">This is usually temporary.</p>
                    <Button size="sm" variant="outline" onClick={() => setAttempt(attempt + 1)}>Retry</Button>
                </div>
            ) : report ? <Results report={report} /> : (
                <div aria-label="Loading the channel report" className="space-y-6">
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 lg:gap-6">
                        {[1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-32 rounded-2xl" />)}
                    </div>
                    <Skeleton className="h-80 rounded-2xl" />
                </div>
            )}
        </>
    );
}

function Results({ report }: { report: Report }) {
    const { totals, undatedWins, otherOrderRevenue } = report;
    const rows = report.channels
        .filter((channel) => hasAnything(channel.current) || hasAnything(channel.previous))
        .sort((a, b) => b.current.leads - a.current.leads || b.previous.leads - a.previous.leads);
    const change = (key: Reached | "leads") => {
        const text = changeText(totals.current[key], totals.previous[key]);
        return text[0]!.toUpperCase() + text.slice(1);
    };

    return (
        <>
            <p className="text-sm text-muted-foreground">
                {periodText(report.period)}, compared with {periodText(report.previousPeriod)}. India time.
            </p>

            {rows.length === 0 ? (
                <p className="rounded-lg border border-dashed border-border px-4 py-5 text-sm text-muted-foreground">
                    No new leads in either period. Each channel shows up here once it brings in a lead.{" "}
                    <Link href="/leads/import" className="text-primary hover:underline">Import leads</Link>
                </p>
            ) : (
                <>
                    <div>
                        <p className="text-xs text-muted-foreground mb-2">This period&apos;s new leads, and what they reached before it ended</p>
                        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 lg:gap-6">
                            <StatCard label="New leads" value={totals.current.leads} icon={Users} description={change("leads")} />
                            <StatCard label="Replied" value={totals.current.replied} icon={MessageSquareReply} description={change("replied")} />
                            <StatCard label="Meeting booked" value={totals.current.meetings} icon={CalendarCheck} description={change("meetings")} />
                            <StatCard label="Won" value={totals.current.won} icon={Trophy} description={change("won")} />
                        </div>
                    </div>

                    <Card>
                        <CardHeader>
                            <h2 className="text-sm font-medium">By channel</h2>
                            <CardDescription>Each lead counts once in a column. Percentages are of the channel&apos;s new leads.</CardDescription>
                        </CardHeader>
                        <CardContent>
                            <div className="overflow-x-auto">
                                <table className="w-full min-w-[860px] text-left border-collapse">
                                    <thead>
                                        <tr className="border-b border-border text-xs text-muted-foreground">
                                            <th scope="col" className={`py-3 font-medium ${CHANNEL_COLUMN}`}>Channel</th>
                                            <th scope="col" className="py-3 pl-4 font-medium text-right">New leads</th>
                                            {REACHED.map(({ key, label }) => <th key={key} scope="col" className="py-3 pl-4 font-medium text-right">{label}</th>)}
                                            <th scope="col" className="py-3 pl-4 font-medium text-right">Deal value</th>
                                            <th scope="col" className="py-3 pl-4 font-medium text-right">Order revenue</th>
                                        </tr>
                                    </thead>
                                    <tbody className="text-sm">
                                        {rows.map((channel) => <ChannelRow key={channel.key} label={channel.label} current={channel.current} previous={channel.previous} />)}
                                        <ChannelRow label="All channels" current={totals.current} previous={totals.previous} isTotal />
                                    </tbody>
                                </table>
                            </div>
                        </CardContent>
                    </Card>
                </>
            )}

            <AdSpend period={report.period} />

            <Card>
                <CardHeader>
                    <h2 className="text-sm font-medium">{rows.length > 0 ? "Not in the table" : "Other orders"}</h2>
                </CardHeader>
                <CardContent className="space-y-3 text-sm text-foreground">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
                        <span>Paid orders in this period that did not come from its new leads</span>
                        <span className="sm:text-right"><Revenue current={otherOrderRevenue.current} previous={otherOrderRevenue.previous} /></span>
                    </div>
                    {undatedWins.current > 0 && (
                        <p>
                            {undatedWins.current.toLocaleString("en-US")} of the new leads {undatedWins.current === 1 ? "is" : "are"} marked won with no win date, so
                            {undatedWins.current === 1 ? " it is" : " they are"} not in Won or Deal value.
                        </p>
                    )}
                </CardContent>
            </Card>

            <Card>
                <CardHeader>
                    <h2 className="text-sm font-medium">How these are counted</h2>
                </CardHeader>
                <CardContent>
                    <ul className="list-disc space-y-2 pl-5 text-sm text-muted-foreground">
                        <li>Contacted means an email, message or WhatsApp was sent. Phone calls are not counted.</li>
                        <li>LinkedIn outreach (connection requests too) and replies count when your team marks them in the browser extension or on the lead. Unmarked ones are missing.</li>
                        <li>In WhatsApp, Instagram and Facebook messages, a new lead&apos;s own first message counts as a reply.</li>
                        <li>Deal value is what your team typed in on won leads. It has no currency and is not money received.</li>
                        <li>Order revenue is paid checkout orders less refunds, dated by when checkout started. A refund lowers the period in which checkout started, not the period of the refund.</li>
                        <li>Not recorded means the lead was saved without a source, such as one added by hand or through the API.</li>
                    </ul>
                </CardContent>
            </Card>
        </>
    );
}

function ChannelRow({ label, current, previous, isTotal }: { label: string; isTotal?: boolean } & Compared<Numbers>) {
    return (
        <tr className={`border-b border-border align-top ${isTotal ? "font-medium" : "hover:bg-accent transition-colors"}`}>
            <th scope="row" className={`py-3 text-left text-foreground ${CHANNEL_COLUMN} font-medium`}>
                {label}
                {!current.rates && <Small>Not enough data for a rate</Small>}
            </th>
            <Cell>
                {current.leads.toLocaleString("en-US")}
                <Small>{changeText(current.leads, previous.leads)}</Small>
            </Cell>
            {REACHED.map(({ key }) => (
                <Cell key={key}>
                    {current[key].toLocaleString("en-US")}
                    {current.rates && <Small>{current.rates[key]}%</Small>}
                    <Small>{changeText(current[key], previous[key])}</Small>
                </Cell>
            ))}
            <Cell><DealValue current={current} previous={previous} /></Cell>
            <Cell><Revenue current={current.orderRevenue} previous={previous.orderRevenue} /></Cell>
        </tr>
    );
}

function Cell({ children }: { children: ReactNode }) {
    return <td className="py-3 pl-4 text-right tabular-nums text-foreground whitespace-nowrap">{children}</td>;
}

function Small({ children }: { children: ReactNode }) {
    return <span className="block text-xs font-normal text-muted-foreground">{children}</span>;
}

// A won lead with no value typed in is saved as 0, which is missing rather than worth nothing.
function DealValue({ current, previous }: Compared<Numbers>) {
    const isMissing = ({ won, dealValue }: Numbers) => won > 0 && dealValue === 0;
    if (current.won === 0 && previous.won === 0) return "—";
    return (
        <>
            {isMissing(current) ? "Not entered" : current.dealValue.toLocaleString("en-US")}
            <Small>
                {isMissing(previous) ? "not entered before"
                    : isMissing(current) ? `${previous.dealValue.toLocaleString("en-US")} before`
                    : changeText(current.dealValue, previous.dealValue)}
            </Small>
        </>
    );
}

// One line per currency: they are never added together.
function Revenue({ current, previous }: Compared<Money[]>) {
    const currencies = [...new Set([...current, ...previous].map((item) => item.currency))];
    if (currencies.length === 0) return "—";
    const amountIn = (list: Money[], currency: string) => list.find((item) => item.currency === currency)?.amount ?? 0;
    return currencies.map((currency) => (
        <span key={currency} className="block tabular-nums">
            {money([{ currency, amount: amountIn(current, currency) }])}
            <Small>{changeText(amountIn(current, currency), amountIn(previous, currency), (amount) => money([{ currency, amount }]))}</Small>
        </span>
    ));
}
