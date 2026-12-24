"use client";

import { useEffect, useState, useRef } from "react";
import {
    DollarSign,
    Target,
    PieChart,
    Download
} from "lucide-react";
import {
    Card,
    CardHeader,
    CardTitle,
    CardDescription,
    CardContent
} from "@/components/ui/card";
import { StatCard } from "@/components/dashboard/StatCard"; // Reusing existing components
import { Button } from "@/components/ui/button";
import { neutralizeCsvFormula } from "@/lib/csvFormula";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/Skeleton";
import { getBrowserApiUrl } from "@/lib/api/browserBase";
import { AnalyticsTabs } from "@/components/dashboard/AnalyticsTabs";
import { formatCompact, formatCompactUsd, formatPercent } from "@/lib/formatNumber";
import type { ROIPeriod } from "@/services/analytics/roi";
import {
    XAxis,
    YAxis,
    CartesianGrid,
    Tooltip,
    ResponsiveContainer,
    AreaChart,
    Area
} from "recharts";

const MONTH_OPTIONS = [3, 6, 12] as const;

// AI usage is often a few cents, which the compact format would round to "$0".
function formatCost(value: number) {
    if (value >= 100 || Number.isInteger(value)) return formatCompactUsd(value);
    return value < 0.01 ? "under $0.01" : "$" + value.toFixed(2);
}

export default function ROIDashboardPage() {
    const [data, setData] = useState<any>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [months, setMonths] = useState<number>(6);

    useEffect(() => {
        setLoading(true);
        const ctrl = new AbortController();
        fetch(getBrowserApiUrl(`/analytics/roi?months=${months}`), { signal: ctrl.signal })
            .then(async (res) => {
                if (!res.ok) {
                    const errBody = await res.json().catch(() => ({}));
                    throw new Error(errBody?.error || `Failed to load ROI metrics (HTTP ${res.status})`);
                }
                return res.json();
            })
            .then(json => {
                setData(json);
                setError(null);
                setLoading(false);
            })
            .catch(err => {
                if (err?.name === "AbortError") return;
                console.error(err);
                setError(err?.message || "Failed to load ROI metrics");
                setLoading(false);
            });
        return () => ctrl.abort();
    }, [months]);

    const formatCurrency = formatCompactUsd;
    // Older AI usage records are deleted, so the page says how far back they go.
    const aiCostSince = data?.aiCostSince
        && new Date(data.aiCostSince).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

    // Prevent CSV formula injection: a cell whose text starts with =, +, -, @, tab or CR can
    // be interpreted as a formula by Excel/Sheets when the file is opened. Prefixing
    // with an apostrophe forces spreadsheet apps to treat it as plain text.
    const csvSafeCell = (value: unknown) => {
        let str = value === null || value === undefined ? "" : String(value);
        str = neutralizeCsvFormula(str);
        return JSON.stringify(str);
    };

    const toCsvSection = (title: string, rows: Array<Record<string, unknown>>, fallbackHeaders: string[]) => {
        const headers = rows.length > 0 ? Object.keys(rows[0]) : fallbackHeaders;
        return [
            title,
            headers.join(","),
            ...rows.map((row) => headers.map((h) => csvSafeCell(row[h])).join(",")),
        ].join("\n");
    };

    const exportReport = () => {
        const funnel = data?.funnel || {};
        const financials = data?.financials || {};
        const history: Array<Record<string, unknown>> = Array.isArray(data?.history) ? data.history : [];
        const campaigns: Array<Record<string, unknown>> = Array.isArray(data?.campaigns) ? data.campaigns : [];

        const comparison = data?.comparison;
        const totals = {
            totalLeads: funnel.totalLeads,
            emailsSent: funnel.totalSent,
            opportunities: funnel.opportunities,
            wins: funnel.wins,
            winsWithNoDate: data?.undatedWins,
            conversionRate: funnel.conversionRate,
            aiUsageCost: financials.spend,
            wonDealValue: financials.revenue,
        };
        const periods = (comparison ? [comparison.current, comparison.previous] : []).map((p: ROIPeriod) => ({
            from: p.from, to: p.to, wonDealValue: p.dealValue, aiUsageCost: p.aiCost,
        }));

        const recordsStart = aiCostSince ? `; AI usage records start on ${aiCostSince}` : "";
        const csvSections = [
            toCsvSection(`Funnel & Totals (lifetime${recordsStart})`, [totals], Object.keys(totals)),
            toCsvSection("This month so far vs the same days last month", periods, ["from", "to", "wonDealValue", "aiUsageCost"]),
            toCsvSection("Top Campaigns (lifetime)", campaigns, ["id", "name", "sent", "openRate", "replyRate", "status"]),
            toCsvSection(
                `Won deal value vs AI usage cost (last ${months} months${recordsStart})`,
                history.map((row) => ({ month: row['date'], wonDealValue: row['revenue'], aiUsageCost: row['spend'] })),
                ["month", "wonDealValue", "aiUsageCost"],
            ),
        ];

        const blob = new Blob([csvSections.join("\n\n")], { type: "text/csv;charset=utf-8;" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `campaign-roi-report-${new Date().toISOString().slice(0, 10)}.csv`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
    };

    // The tiles show lifetime totals; the change under them is this month so far against the same days last month.
    const compare = (key: "dealValue" | "aiCost") => {
        const comparison = data?.comparison;
        if (!comparison) return { note: "", trend: undefined };
        const current: number = comparison.current[key];
        const previous: number | null = comparison.previous[key];
        const format = key === "aiCost" ? formatCost : formatCurrency;
        if (previous === null) {
            return { note: `This month so far ${format(current)}. Not enough data for ${formatRange(comparison.previous)} to compare.`, trend: undefined };
        }
        const note = `This month so far ${format(current)}, vs ${format(previous)} for ${formatRange(comparison.previous)}`;
        // Nothing to take a percentage of when last month was zero.
        const delta = previous > 0 ? ((current - previous) / previous) * 100 : 0;
        return { note, trend: delta ? { value: Number(Math.abs(delta).toFixed(1)), isUp: delta > 0, neutral: key === "aiCost" } : undefined };
    };

    const dealValue = compare("dealValue");
    const aiCost = compare("aiCost");
    const undatedWins: number = data?.undatedWins || 0;

    return (
        <div className="space-y-6">
            <AnalyticsTabs />
            <div className="flex justify-between items-end mb-8">
                <div>
                    <h1 className="text-[40px] leading-[1.15] font-semibold text-foreground mb-1">Campaign ROI</h1>
                    <p className="text-muted-foreground max-w-xl">
                        See the value of deals marked won, what AI usage cost, and how campaigns are doing.
                    </p>
                </div>
                <div className="flex gap-2">
                    <div
                        className="glass inline-flex items-center gap-[3px] rounded-[3px] p-[3px]"
                        title="Sets the Won deal value vs AI usage cost chart's time window. KPI totals and campaign stats below are lifetime, not scoped to this range."
                    >
                        {MONTH_OPTIONS.map((opt) => (
                            <Button
                                key={opt}
                                size="sm"
                                variant={months === opt ? "default" : "ghost"}
                                className={months === opt ? "" : "text-muted-foreground"}
                                onClick={() => setMonths(opt)}
                            >
                                {opt}mo
                            </Button>
                        ))}
                    </div>
                    <Button variant="outline" className="border-border" onClick={exportReport} disabled={loading}>
                        <Download className="w-4 h-4 mr-2" />
                        Export Report
                    </Button>
                </div>
            </div>

            {/* KPI Grid */}
            <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted-foreground mb-2">Lifetime totals</p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
                {loading ? [1, 2, 3].map(i => <Skeleton key={i} className="h-32 rounded-2xl" />) : (
                    <>
                        <StatCard
                            label="Won deal value"
                            value={formatCurrency(data?.financials?.revenue || 0)}
                            icon={DollarSign}
                            description={`All deals marked won. ${dealValue.note}`}
                            trend={dealValue.trend}
                        />
                        <StatCard
                            label="AI usage cost"
                            value={formatCost(data?.financials?.spend || 0)}
                            icon={PieChart}
                            description={`Recorded AI model usage${aiCostSince ? ` since ${aiCostSince}` : ""}. ${aiCost.note}`}
                            trend={aiCost.trend}
                        />
                        <StatCard
                            label="Conversion Rate"
                            value={formatPercent(data?.funnel?.conversionRate ?? null)}
                            icon={Target}
                            description="Lead to Win Velocity"
                        />
                    </>
                )}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
                {/* Main Revenue Chart */}
                <div className="lg:col-span-2 space-y-8">
                    <Card>
                        <CardHeader>
                            <CardTitle>Won deal value vs AI usage cost ({months}mo)</CardTitle>
                            <CardDescription>
                                By month over the last {months} months.
                                {aiCostSince && ` AI usage records start on ${aiCostSince}.`}
                                {undatedWins > 0 && ` Not shown here: ${undatedWins} ${undatedWins === 1 ? "win" : "wins"} with no date.`}
                            </CardDescription>
                        </CardHeader>
                        <CardContent>
                            <div className="h-[300px] w-full mt-4">
                                {loading ? <Skeleton className="w-full h-full" /> : (
                                    <ResponsiveContainer width="100%" height="100%" minHeight={1}>
                                        <AreaChart data={data?.history}>
                                            <defs>
                                                <linearGradient id="colorRev" x1="0" y1="0" x2="0" y2="1">
                                                    <stop offset="5%" stopColor="hsl(var(--chart-1))" stopOpacity={0.3} />
                                                    <stop offset="95%" stopColor="hsl(var(--chart-1))" stopOpacity={0} />
                                                </linearGradient>
                                                <linearGradient id="colorSpend" x1="0" y1="0" x2="0" y2="1">
                                                    <stop offset="5%" stopColor="hsl(var(--chart-2))" stopOpacity={0.3} />
                                                    <stop offset="95%" stopColor="hsl(var(--chart-2))" stopOpacity={0} />
                                                </linearGradient>
                                            </defs>
                                            <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                                            <XAxis dataKey="date" stroke="hsl(var(--muted-foreground))" fontSize={12} tickLine={false} axisLine={false} />
                                            <YAxis stroke="hsl(var(--muted-foreground))" fontSize={12} tickLine={false} axisLine={false} tickFormatter={(val) => formatCompactUsd(Number(val))} />
                                            <Tooltip
                                                contentStyle={{ backgroundColor: 'hsl(var(--card))', border: '1px solid hsl(var(--border))', borderRadius: '8px' }}
                                                itemStyle={{ color: 'hsl(var(--foreground))' }}
                                            />
                                            <Area type="monotone" dataKey="revenue" stroke="hsl(var(--chart-1))" strokeWidth={3} fillOpacity={1} fill="url(#colorRev)" name="Won deal value" />
                                            <Area type="monotone" dataKey="spend" stroke="hsl(var(--chart-2))" strokeWidth={3} fillOpacity={1} fill="url(#colorSpend)" name="AI usage cost" />
                                        </AreaChart>
                                    </ResponsiveContainer>
                                )}
                            </div>
                        </CardContent>
                    </Card>

                    <Card>
                        <CardHeader>
                            <CardTitle>Top Campaigns</CardTitle>
                            <CardDescription>Highest performing agents by deal volume</CardDescription>
                        </CardHeader>
                        <CardContent>
                            <div className="overflow-x-auto">
                                <table className="w-full text-left border-collapse">
                                    <thead>
                                        <tr className="border-b border-border text-xs text-muted-foreground uppercase tracking-wider">
                                            <th className="py-3 font-semibold">Campaign Name</th>
                                            <th className="py-3 font-semibold">Status</th>
                                            <th className="py-3 font-semibold text-right">Sent</th>
                                            <th className="py-3 font-semibold text-right">Open Rate</th>
                                            <th className="py-3 font-semibold text-right">Reply Rate</th>
                                        </tr>
                                    </thead>
                                    <tbody className="text-sm">
                                        {loading ? (
                                            <tr><td colSpan={5} className="py-4 text-center text-muted-foreground">Loading...</td></tr>
                                        ) : data?.campaigns?.slice(0, 5).map((c: any) => (
                                            <tr key={c.id} className="border-b border-border group hover:bg-accent transition-colors">
                                                <td className="py-3 font-medium text-foreground group-hover:text-primary transition-colors">{c.name}</td>
                                                <td className="py-3">
                                                    <Badge
                                                        variant={c.status === 'active' ? 'success' : c.status === 'completed' ? 'default' : 'warning'}
                                                        className="py-0.5 px-2 text-[10px] uppercase"
                                                    >
                                                        {c.status}
                                                    </Badge>
                                                </td>
                                                <td className="py-3 text-right font-mono text-muted-foreground">{formatCompact(c.sent)}</td>
                                                <td className="py-3 text-right font-mono text-foreground">
                                                    {c.sent ? `${c.openRate.toFixed(1)}%` : "—"}
                                                </td>
                                                <td className="py-3 text-right font-mono text-foreground">
                                                    {c.sent ? `${c.replyRate.toFixed(1)}%` : "—"}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </CardContent>
                    </Card>
                </div>

                {/* Sidebar Funnel */}
                <div className="space-y-6">
                    <Card>
                        <CardHeader>
                            <CardTitle>Conversion Funnel</CardTitle>
                            <CardDescription>Track lead progression through your sales pipeline</CardDescription>
                        </CardHeader>
                        <CardContent>
                            <div className="space-y-6 mt-2">
                                {/* Funnel Steps */}
                                <div className="relative">
                                    <div className="absolute left-3 top-0 bottom-0 w-0.5 bg-gradient-to-b from-primary to-transparent opacity-30" />

                                    <FunnelStep
                                        label="Emails sent"
                                        count={data?.funnel?.totalSent || 0}
                                        color="bg-primary"
                                        percent={100}
                                    />
                                    <FunnelStep
                                        label="Opportunities"
                                        count={data?.funnel?.opportunities || 0}
                                        color="bg-primary"
                                        percent={data?.funnel?.totalSent ? (data.funnel.opportunities / data.funnel.totalSent * 100) : 0}
                                    />
                                    <FunnelStep
                                        label="Closed Won"
                                        count={data?.funnel?.wins || 0}
                                        color="bg-success"
                                        percent={data?.funnel?.totalSent ? (data.funnel.wins / data.funnel.totalSent * 100) : 0}
                                    />
                                </div>
                            </div>
                        </CardContent>
                    </Card>
                </div>
            </div>
        </div>
    );
}

// "1 to 23 Nov". The API sends India-time calendar dates, so they are formatted as written.
function formatRange({ from, to }: ROIPeriod) {
    const last = new Date(to).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
    return from === to ? last : `${Number(from.slice(8))} to ${last}`;
}

function FunnelStep({ label, count, color, percent }: any) {
    const barRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (barRef.current) {
            barRef.current.style.width = `${Math.max(percent, 2)}%`;
        }
    }, [percent]);

    return (
        <div className="relative pl-8 py-3 group">
            <div className={`absolute left-[9px] top-5 w-2 h-2 rounded-full ${color} shadow-[0_0_8px_currentColor]`} />
            <div className="flex justify-between items-end mb-1">
                <span className="text-sm font-medium text-foreground group-hover:text-primary transition-colors">{label}</span>
                <span className="text-xs font-mono text-muted-foreground">{count.toLocaleString()}</span>
            </div>
            <div className="h-2 w-full bg-muted rounded-full overflow-hidden">
                <div
                    ref={barRef}
                    className={`h-full ${color} transition-all duration-1000 ease-out`}
                    title={`${label}: ${percent}%`}
                />
            </div>
        </div>
    );
}
