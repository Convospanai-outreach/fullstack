"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/Skeleton";
import { getBrowserApiUrl } from "@/lib/api/browserBase";
import { ReplyMood, type ReplyMoodWeek } from "./ReplyMood";
import { changeText, periodText } from "./channelReportCopy";

// One week of growth in plain words (GET /analytics/pulse, docs/product/METRICS.md). The sentences and the actions come
// from the API as they are: apps/api/src/modules/growth/pulseRules.ts.

type Compared<T> = { current: T; previous: T };
type Action = { key: string; what: string; why: string; worth: { value: number; unit: "meetings" | "replies" | "leads"; how: string } | null; href: string };
type Week = {
    weekStart: string;
    thisWeekStart: string;
    soFar: boolean;
    period: { from: string; to: string };
    previousPeriod: { from: string; to: string };
};
type Filled = Week & {
    isNewTeam: false;
    headline: string;
    numbers: Compared<Record<"leads" | "replies" | "meetings" | "won", number>>;
    funnel: Array<{ key: string; label: string; count: number; percent: number | null; usualPercent: number | null; losesMost: boolean }>;
    channels: Array<{ key: string; label: string } & Compared<{ leads: number; meetings: number }>>;
    actions: Action[];
    notSeen: string[];
    /** Missing while the API is older than this page. */
    replyMood?: ReplyMoodWeek[] | undefined;
};
type Pulse = (Week & { isNewTeam: true }) | Filled;

const NUMBERS = [
    { key: "leads", label: "New leads" },
    { key: "replies", label: "Leads who replied" },
    { key: "meetings", label: "Meetings booked" },
    { key: "won", label: "Deals won" },
] as const;
const CHANNELS_SHOWN = 5;

const shown = (value: number) => value.toLocaleString("en-US");
const change = (current: number, previous: number) => {
    const text = changeText(current, previous);
    return text[0]!.toUpperCase() + text.slice(1);
};

/** Whole weeks from a Monday, as a date the API takes. Dates only, so no time zone comes into it. */
function weeksFrom(weekStart: string, weeks: number) {
    const day = new Date(`${weekStart}T00:00:00.000Z`);
    day.setUTCDate(day.getUTCDate() + weeks * 7);
    return day.toISOString().slice(0, 10);
}

export function GrowthPulse() {
    // Null is the last full week, which the server works out.
    const [week, setWeek] = useState<string | null>(null);
    const [thisWeek, setThisWeek] = useState<string | null>(null);
    const [pulse, setPulse] = useState<Pulse | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        setPulse(null);
        setError(null);
        const ctrl = new AbortController();
        fetch(getBrowserApiUrl(`/analytics/pulse${week ? `?week=${week}` : ""}`), { signal: ctrl.signal })
            .then(async (res) => {
                const body = await res.json().catch(() => null);
                if (ctrl.signal.aborted) return;
                // A server fault has no message worth reading. A refused date or role does.
                if (!res.ok || !body) throw new Error((res.status < 500 && body?.error) || "Could not load the Growth Pulse");
                setPulse(body);
                setThisWeek(body.thisWeekStart);
            })
            .catch((err) => {
                if (!ctrl.signal.aborted) setError(err?.message || "Could not load the Growth Pulse");
            });
        return () => ctrl.abort();
    }, [week, attempt]);

    // From the week asked for, not the one on screen, so the buttons keep working and keep the focus while a week loads.
    const from = week ?? (thisWeek && weeksFrom(thisWeek, -1));
    const atThisWeek = !!from && !!thisWeek && from >= thisWeek;
    const said = error ? "" : !pulse ? "Loading the Growth Pulse"
        : pulse.isNewTeam ? "The Growth Pulse has loaded. There are no leads yet." : `${periodText(pulse.period)}. ${pulse.headline}`;

    return (
        <>
            <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
                <div>
                    <h1 className="text-[40px] leading-[1.15] font-medium text-foreground mb-1">Growth Pulse</h1>
                    <p className="text-muted-foreground max-w-xl">What changed in a week, where leads are lost, and what to do next.</p>
                    <p role="status" className="sr-only">{said}</p>
                </div>
                <div className="flex gap-2">
                    <Button size="sm" variant="outline" disabled={!from} onClick={() => from && setWeek(weeksFrom(from, -1))}>Previous week</Button>
                    <Button
                        size="sm"
                        variant="outline"
                        className="aria-disabled:cursor-default aria-disabled:opacity-50"
                        disabled={!from}
                        aria-disabled={atThisWeek}
                        onClick={() => from && !atThisWeek && setWeek(weeksFrom(from, 1))}
                    >
                        Next week
                    </Button>
                </div>
            </div>

            {error ? (
                <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
                    <p className="text-destructive">{error}</p>
                    <p className="text-muted-foreground">This is usually temporary.</p>
                    <Button size="sm" variant="outline" onClick={() => setAttempt(attempt + 1)}>Retry</Button>
                </div>
            ) : !pulse ? (
                <div aria-hidden="true" className="space-y-6">
                    <Skeleton className="h-16" />
                    <Skeleton className="h-24" />
                    <Skeleton className="h-72" />
                </div>
            ) : pulse.isNewTeam ? <FirstSteps /> : <Results pulse={pulse} />}
        </>
    );
}

function FirstSteps() {
    return (
        <Panel title="Your first pulse starts with your first lead">
            <p className="mb-4 text-sm text-muted-foreground">There is nothing to compare yet. These steps get you there.</p>
            <ol className="list-decimal space-y-2 pl-5 text-sm text-foreground">
                <li><Link href="/setup" className="text-primary hover:underline">Finish setup</Link>, so you can send from your own mailbox.</li>
                <li><Link href="/leads/import" className="text-primary hover:underline">Import leads</Link> from a CSV file.</li>
                <li><Link href="/campaigns/new" className="text-primary hover:underline">Start a campaign</Link> to contact them.</li>
            </ol>
        </Panel>
    );
}

function Results({ pulse }: { pulse: Filled }) {
    const { numbers, funnel, actions } = pulse;
    const channels = pulse.channels
        .filter(({ current, previous }) => current.leads > 0 || previous.leads > 0)
        .sort((a, b) => b.current.leads - a.current.leads || b.previous.leads - a.previous.leads);
    const more = channels.length - CHANNELS_SHOWN;
    const newLeads = funnel[0]!.count;

    return (
        <>
            <div className="space-y-1">
                <p className="max-w-3xl text-xl font-medium text-foreground">{pulse.headline}</p>
                <p className="text-sm text-muted-foreground">
                    {pulse.soFar && "This week so far: "}{periodText(pulse.period)}, compared with {periodText(pulse.previousPeriod)}. India time.
                </p>
            </div>

            <div>
                <p className="mb-2 text-xs text-muted-foreground">Everything that happened in the week, for any lead</p>
                <dl className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                    {NUMBERS.map(({ key, label }) => (
                        <div key={key} className="rounded-lg border border-border bg-card p-4">
                            <dt className="text-sm text-muted-foreground">{label}</dt>
                            <dd className="mt-1 text-3xl font-medium tabular-nums text-foreground">{shown(numbers.current[key])}</dd>
                            <dd className="mt-1 text-xs tabular-nums text-muted-foreground">{change(numbers.current[key], numbers.previous[key])}</dd>
                        </div>
                    ))}
                </dl>
            </div>

            <Panel title="Where leads are lost">
                {newLeads === 0 ? <Empty>No new leads came in, so there are no steps to follow.</Empty> : (
                    <>
                        <p className="mb-4 text-sm text-muted-foreground">
                            Only the week&apos;s new leads, and how many got at least this far before it ended. A later step counts for the earlier ones
                            too. The four numbers above count every lead, old or new, so the two can differ.
                        </p>
                        <Table label="Where leads are lost" head={["Step", "Leads", "Of the step before", "Four weeks before"]}>
                            {funnel.map(({ key, label, count, percent, usualPercent, losesMost }, index) => (
                                <Row key={key} label={label} note={losesMost ? "Most leads are lost here" : undefined}>
                                    <Cell>{shown(count)}</Cell>
                                    <Cell>{index === 0 ? "—" : <Percent value={percent} />}</Cell>
                                    <Cell>{index === 0 ? "—" : <Percent value={usualPercent} />}</Cell>
                                </Row>
                            ))}
                        </Table>
                    </>
                )}
            </Panel>

            <Panel title="New leads by channel">
                {channels.length === 0 ? <Empty>No new leads in either week.</Empty> : (
                    <Table label="New leads by channel" head={["Channel", "New leads", "Meeting booked"]}>
                        {channels.slice(0, CHANNELS_SHOWN).map(({ key, label, current, previous }) => (
                            <Row key={key} label={label}>
                                <Cell>{shown(current.leads)}<Small nowrap>{changeText(current.leads, previous.leads)}</Small></Cell>
                                <Cell>{shown(current.meetings)}<Small nowrap>{changeText(current.meetings, previous.meetings)}</Small></Cell>
                            </Row>
                        ))}
                    </Table>
                )}
                <p className="mt-4 text-sm text-muted-foreground">
                    {more > 0 && `${more} more ${more === 1 ? "channel" : "channels"} not listed. `}
                    <Link href="/analytics/channels" className="text-primary hover:underline">See the full channel report</Link>
                </p>
            </Panel>

            <Panel title="Do this next">
                {actions.length === 0 ? <p className="text-sm text-foreground">Nothing needs to change this week.</p> : (
                    <ol className="divide-y divide-border">
                        {actions.map(({ key, what, why, worth, href }) => (
                            <li key={key} className="space-y-1 py-3 text-sm first:pt-0 last:pb-0">
                                <Link href={href} className="font-medium text-primary hover:underline">{what}</Link>
                                <p className="text-foreground">{why}</p>
                                <p className="text-muted-foreground">{worth ? `Size: ${sizeText(worth)} (${worth.how})` : "Too early to size"}</p>
                            </li>
                        ))}
                    </ol>
                )}
            </Panel>

            {pulse.replyMood && <Panel title="Reply mood"><ReplyMood weeks={pulse.replyMood} /></Panel>}

            <Panel title="What we could not see">
                <ul className="list-disc space-y-2 pl-5 text-sm text-muted-foreground">
                    {pulse.notSeen.map((line) => <li key={line}>{line}</li>)}
                </ul>
            </Panel>
        </>
    );
}

// Estimates are fractions. Shown whole, because a decimal would look more certain than it is.
function sizeText({ value, unit }: NonNullable<Action["worth"]>) {
    const one = { meetings: "meeting", replies: "reply", leads: "lead" }[unit];
    if (value < 1) return `less than 1 ${one}`;
    const whole = Math.round(value);
    return `${Number.isInteger(value) ? "" : "about "}${shown(whole)} ${whole === 1 ? one : unit}`;
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
    const id = useId();
    return (
        <section aria-labelledby={id} className="rounded-lg border border-border bg-card p-5">
            <h2 id={id} className="mb-3 text-sm font-medium text-foreground">{title}</h2>
            {children}
        </section>
    );
}

function Empty({ children }: { children: ReactNode }) {
    return (
        <p className="rounded-lg border border-dashed border-border px-4 py-5 text-sm text-muted-foreground">
            {children} <Link href="/leads/import" className="text-primary hover:underline">Import leads</Link>
        </p>
    );
}

function Table({ label, head, children }: { label: string; head: string[]; children: ReactNode }) {
    return (
        <div role="region" aria-label={label} tabIndex={0} className="overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <table className="w-full border-collapse text-left text-sm">
                <thead>
                    <tr className="text-xs text-muted-foreground">
                        {head.map((title, index) => (
                            <th key={title} scope="col" className={`pb-2 align-bottom font-medium ${index === 0 ? "pl-2" : "pl-2 pr-2 text-right"}`}>{title}</th>
                        ))}
                    </tr>
                </thead>
                <tbody>{children}</tbody>
            </table>
        </div>
    );
}

function Row({ label, note, children }: { label: string; note?: string | undefined; children: ReactNode }) {
    return (
        <tr className={`border-t border-border align-top ${note ? "bg-accent" : ""}`}>
            <th scope="row" className="py-2.5 pl-2 font-medium text-foreground">{label}{note && <Small>{note}</Small>}</th>
            {children}
        </tr>
    );
}

function Cell({ children }: { children: ReactNode }) {
    return <td className="py-2.5 pl-2 pr-2 text-right tabular-nums text-foreground">{children}</td>;
}

function Small({ nowrap, children }: { nowrap?: boolean; children: ReactNode }) {
    return <span className={`block text-xs font-normal text-muted-foreground ${nowrap ? "whitespace-nowrap" : ""}`}>{children}</span>;
}

function Percent({ value }: { value: number | null }) {
    return value === null ? <span className="inline-block min-w-16 text-xs text-muted-foreground">Not enough data</span> : `${value}%`;
}
