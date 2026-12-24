"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/Skeleton";
import { AdSpendEntries } from "./AdSpendEntries";
import { AdSpendForm } from "./AdSpendForm";
import { AdSpendImport } from "./AdSpendImport";
import { SPEND_URL, amountText, type SpendOptions } from "./adSpendCopy";
import { changeText } from "./channelReportCopy";

// Ad spend and what it bought (GET /analytics/ad-spend, docs/product/METRICS.md). It loads apart from the channel report,
// so the rest of the page works when this request fails or the API does not have it yet.

type Cost = {
    spend: number | null; isPart: boolean; coveredDays: number; days: number;
    leads: number; meetings: number; costPerLead: number | null; costPerMeeting: number | null;
};
type Line = { channel: string; label: string; currency: string; current: Cost; previous: Cost };
type Campaigns = {
    rows: Array<{ campaignName: string; currency: string; spend: number; isPart: boolean; leads: number; costPerLead: number | null }>;
    leads: number; leadsWithoutCampaign: number; leadsWithoutSpend: number;
};
type Report = SpendOptions & { hasSpend: boolean; canEdit: boolean; lines: Line[]; campaigns: Campaigns | null };

const FIRST_COLUMN = "min-w-[130px] pr-4 max-md:sticky max-md:left-0 max-md:bg-card md:min-w-[165px]";
const SCROLL_BOX = "overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function AdSpend({ period: { from, to } }: { period: { from: string; to: string } }) {
    const [report, setReport] = useState<Report | null>(null);
    const [failed, setFailed] = useState(false);
    const [version, setVersion] = useState(0);
    const [panel, setPanel] = useState<"form" | "csv" | null>(null);
    const [showsEntries, setShowsEntries] = useState(false);

    useEffect(() => {
        const ctrl = new AbortController();
        setFailed(false);
        fetch(`${SPEND_URL}?${new URLSearchParams({ from, to })}`, { signal: ctrl.signal })
            .then(async (res) => {
                const body = await res.json();
                if (ctrl.signal.aborted) return;
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                setReport(body);
            })
            .catch(() => { if (!ctrl.signal.aborted) setFailed(true); });
        return () => ctrl.abort();
    }, [from, to, version]);

    const reload = () => setVersion((current) => current + 1);

    if (failed) {
        return (
            <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
                <p className="text-destructive">Could not load ad spend.</p>
                <p className="text-muted-foreground">This is usually temporary.</p>
                <Button size="sm" variant="outline" onClick={reload}>Retry</Button>
            </div>
        );
    }
    if (!report) return <div role="status"><span className="sr-only">Loading ad spend</span><Skeleton className="h-20 rounded-2xl" /></div>;

    const editor = panel && (
        panel === "form"
            ? <AdSpendForm options={report} onSaved={() => { setPanel(null); reload(); }} onCancel={() => setPanel(null)}>
                <Button type="button" size="sm" variant="link" onClick={() => setPanel("csv")}>Import a CSV file instead</Button>
            </AdSpendForm>
            : <AdSpendImport options={report} onSaved={reload} onClose={() => setPanel(null)}>
                <Button type="button" size="sm" variant="link" onClick={() => setPanel("form")}>Type it in instead</Button>
            </AdSpendImport>
    );
    const addButton = report.canEdit && !panel && <Button size="sm" variant="outline" onClick={() => setPanel("form")}>Add ad spend</Button>;

    if (!report.hasSpend && !panel) {
        return (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed border-border px-4 py-5 text-sm text-muted-foreground">
                <p>No ad spend entered yet. {report.canEdit ? "Add it to see what a new lead and a meeting cost." : "A team member who can edit adds it here."}</p>
                {addButton}
            </div>
        );
    }

    return (
        <Card>
            <CardHeader>
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1.5">
                        <h2 className="text-sm font-medium">Ad spend</h2>
                        <CardDescription>Cost per lead is the spend in these dates divided by the channel&apos;s new leads.</CardDescription>
                    </div>
                    {addButton}
                </div>
            </CardHeader>
            <CardContent className="space-y-6">
                {editor}
                {report.hasSpend && (
                    <>
                        {report.lines.length > 0 ? <Costs lines={report.lines} campaigns={report.campaigns} /> : (
                            <p className="text-sm text-muted-foreground">No ad spend is entered for these dates or the ones before.</p>
                        )}
                        <div className="space-y-3">
                            <Button size="sm" variant="outline" aria-expanded={showsEntries} onClick={() => setShowsEntries(!showsEntries)}>
                                {showsEntries ? "Hide entries" : "See all entries"}
                            </Button>
                            {showsEntries && <AdSpendEntries options={report} canEdit={report.canEdit} version={version} onChanged={reload} />}
                        </div>
                    </>
                )}
            </CardContent>
        </Card>
    );
}

function Costs({ lines, campaigns }: { lines: Line[]; campaigns: Campaigns | null }) {
    const labels = lines.map(({ label }) => label);
    const mixed = [...new Set(labels.filter((label, i) => labels.indexOf(label) !== i))];
    const hasShare = lines.some(({ current, previous }) => current.isPart || previous.isPart) || campaigns?.rows.some(({ isPart }) => isPart);
    return (
        <>
            <div role="region" aria-label="Cost by channel" tabIndex={0} className={SCROLL_BOX}>
                <table className="w-full min-w-[720px] border-collapse text-left">
                    <thead>
                        <Headers names={["Channel", "Spend", "New leads", "Cost per lead", "Meeting booked", "Cost per meeting"]} />
                    </thead>
                    <tbody className="text-sm">
                        {lines.map(({ channel, label, currency, current, previous }) => (
                            <tr key={`${channel} ${currency}`} className="border-b border-border align-top">
                                <th scope="row" className={`py-3 text-left font-medium text-foreground ${FIRST_COLUMN}`}>{label}</th>
                                <SpendCell currency={currency} current={current} previous={previous} />
                                <Cell>{current.leads.toLocaleString("en-US")}<Small>{changeText(current.leads, previous.leads)}</Small></Cell>
                                <CostCell currency={currency} current={current.costPerLead} previous={previous.costPerLead} />
                                <Cell>{current.meetings.toLocaleString("en-US")}<Small>{changeText(current.meetings, previous.meetings)}</Small></Cell>
                                <CostCell currency={currency} current={current.costPerMeeting} previous={previous.costPerMeeting} />
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            {(hasShare || mixed.length > 0) && (
                <div className="space-y-2 text-sm text-muted-foreground">
                    {hasShare && <p>Spend entered for longer than these dates is split evenly by day, and only the share for these dates is shown.</p>}
                    {mixed.map((label) => (
                        <p key={label}>{label} has spend in more than one currency. Each line divides by all of its leads, so each cost covers only that currency&apos;s part.</p>
                    ))}
                </div>
            )}
            <CampaignCosts campaigns={campaigns} />
        </>
    );
}

function CampaignCosts({ campaigns }: { campaigns: Campaigns | null }) {
    if (!campaigns) return <p className="text-sm text-muted-foreground">Cost by campaign is only available for Facebook and Instagram ads.</p>;
    const { rows, leads, leadsWithoutCampaign, leadsWithoutSpend } = campaigns;
    if (rows.length === 0) return <p className="text-sm text-muted-foreground">Cost by campaign is not available: the spend entered for these dates has no campaign names.</p>;
    if (leads > 0 && leadsWithoutCampaign === leads) {
        return <p className="text-sm text-muted-foreground">Cost by campaign is not available: none of the {leads.toLocaleString("en-US")} new leads from these ads carry a campaign name.</p>;
    }
    return (
        <div className="space-y-3">
            <h3 className="text-sm font-medium">Facebook and Instagram ads by campaign</h3>
            <div role="region" aria-label="Cost by campaign" tabIndex={0} className={SCROLL_BOX}>
                <table className="w-full min-w-[480px] border-collapse text-left">
                    <thead><Headers names={["Campaign", "Spend", "New leads", "Cost per lead"]} /></thead>
                    <tbody className="text-sm">
                        {rows.map((row) => (
                            <tr key={`${row.campaignName} ${row.currency}`} className="border-b border-border align-top">
                                <th scope="row" className={`break-words py-3 text-left font-medium text-foreground max-md:max-w-[130px] ${FIRST_COLUMN}`}>{row.campaignName}</th>
                                <Cell>{amountText(row.spend, row.currency)}{row.isPart && <Small>Share of longer entries</Small>}</Cell>
                                <Cell>{row.leads.toLocaleString("en-US")}</Cell>
                                <Cell>{row.costPerLead === null ? "Not available" : amountText(row.costPerLead, row.currency)}</Cell>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            <div className="space-y-2 text-sm text-muted-foreground">
                {leadsWithoutCampaign > 0 && (
                    <p>
                        {leadsWithoutCampaign.toLocaleString("en-US")} of the {leads.toLocaleString("en-US")} new leads from these ads carry no campaign name, so a
                        campaign can look more expensive than it was.
                    </p>
                )}
                {leadsWithoutSpend > 0 && (
                    <p>{leadsWithoutSpend.toLocaleString("en-US")} {leadsWithoutSpend === 1 ? "lead names" : "leads name"} a campaign with no spend entered for these dates.</p>
                )}
            </div>
        </div>
    );
}

function SpendCell({ currency, current, previous }: { currency: string; current: Cost; previous: Cost }) {
    const text = (amount: number) => amountText(amount, currency);
    const isPartial = ({ coveredDays, days }: Cost) => coveredDays > 0 && coveredDays < days;
    return (
        <Cell>
            {current.spend === null ? "No spend entered" : text(current.spend)}
            <Small>
                {previous.spend === null ? "No spend entered before"
                    : current.spend === null ? `${text(previous.spend)} before`
                    : changeText(current.spend, previous.spend, text)}
            </Small>
            {current.isPart && <Small>Share of longer entries</Small>}
            {isPartial(current) && <Small>Covers {current.coveredDays} of {current.days} days</Small>}
            {previous.isPart && <Small>Before: share of longer entries</Small>}
            {isPartial(previous) && <Small>Before: {previous.coveredDays} of {previous.days} days</Small>}
        </Cell>
    );
}

function CostCell({ currency, current, previous }: { currency: string; current: number | null; previous: number | null }) {
    const text = (amount: number) => amountText(amount, currency);
    return (
        <Cell>
            {current === null ? "Not available" : text(current)}
            <Small>{previous === null ? "not available before" : current === null ? `${text(previous)} before` : changeText(current, previous, text)}</Small>
        </Cell>
    );
}

function Headers({ names }: { names: string[] }) {
    return (
        <tr className="border-b border-border text-xs text-muted-foreground">
            {names.map((name, i) => <th key={name} scope="col" className={`py-3 font-medium ${i === 0 ? FIRST_COLUMN : "pl-4 text-right"}`}>{name}</th>)}
        </tr>
    );
}

function Cell({ children }: { children: ReactNode }) {
    return <td className="whitespace-nowrap py-3 pl-4 text-right tabular-nums text-foreground">{children}</td>;
}

function Small({ children }: { children: ReactNode }) {
    return <span className="block text-xs font-normal text-muted-foreground">{children}</span>;
}
