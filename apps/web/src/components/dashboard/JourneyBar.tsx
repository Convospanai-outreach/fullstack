"use client";

import Link from "next/link";
import useSWR from "swr";
import { frameFetch } from "@/lib/api/frameFetch";
import { ArrowRight } from "lucide-react";
import { journeyNext, type JourneyCounts, type JourneyStage, type NeedsYouItem } from "@/lib/journeyNext";

const fetcher = async (url: string) => {
    const res = await frameFetch(url, { cache: "no-store" });
    if (!res.ok) throw new Error(`${url} ${res.status}`);
    return res.json();
};

// Counts change slowly; don't refetch on every page change or window focus.
const SWR_OPTIONS = { dedupingInterval: 60_000, revalidateOnFocus: false, refreshInterval: 120_000 };

const STAGES: { key: JourneyStage; step: number; label: string; href: string; count: (c: JourneyCounts) => number }[] = [
    { key: "find", step: 1, label: "Leads", href: "/leads", count: (c) => c.leads },
    { key: "engage", step: 2, label: "Reached", href: "/campaigns", count: (c) => c.reached },
    { key: "respond", step: 3, label: "Engaged", href: "/inbox", count: (c) => c.engaged },
    { key: "convert", step: 4, label: "Meetings", href: "/pipeline", count: (c) => c.meetings },
];

// The journey bar: fixed under the header on every dashboard page. One count per funnel step
// (the same four steps as the sidebar) and the one thing that keeps the funnel moving.
// If the counts can't load it renders nothing, so an outage never reads as an empty funnel.
export function JourneyBar() {
    const { data: counts, error } = useSWR<JourneyCounts>("/api/dashboard/journey", fetcher, SWR_OPTIONS);
    // Same key as Home's "Needs you", so the two share one request.
    const { data: needs, error: needsError } = useSWR<{ needsYou: NeedsYouItem[] }>("/api/proxy/dashboard/needs-you", fetcher, SWR_OPTIONS);
    if (error) return null;

    const next = counts ? journeyNext(counts, needsError ? null : needs?.needsYou ?? null) : null;

    return (
        <>
            <div
                aria-label="Funnel journey"
                role="region"
                className="fixed top-[51px] left-0 right-0 z-30 h-11 border-b border-border bg-[var(--header-bg)] backdrop-blur-[16px] transition-[left] duration-300 ease-in-out motion-reduce:transition-none lg:left-[var(--sidebar-w,232px)]"
            >
                <div className="flex h-full items-center gap-3 overflow-x-auto whitespace-nowrap px-4 lg:px-12">
                    <ol className="flex items-center gap-1">
                        {STAGES.map((stage, i) => {
                            const flagged = next?.stage === stage.key;
                            return (
                                <li key={stage.key} className="flex items-center gap-1">
                                    {i > 0 && <span aria-hidden className="h-px w-3 bg-border" />}
                                    <Link
                                        href={stage.href}
                                        className={`flex items-center gap-1.5 rounded-[3px] px-2 py-1 text-[12px] transition-colors ${
                                            flagged ? "bg-warning/10 text-warning ring-1 ring-warning/40" : "text-muted-foreground hover:bg-accent hover:text-foreground"
                                        }`}
                                    >
                                        <span aria-hidden className="flex h-4 w-4 items-center justify-center rounded-full border border-current text-[10px] leading-none">{stage.step}</span>
                                        <span>{stage.label}</span>
                                        <span className={`font-display text-[15px] font-medium tabular-nums ${flagged ? "" : "text-foreground"}`}>
                                            {counts ? stage.count(counts).toLocaleString() : "–"}
                                        </span>
                                        {stage.key === "find" && counts && counts.newLeads > 0 && (
                                            <span className="text-[11px] text-success">+{counts.newLeads} this week</span>
                                        )}
                                    </Link>
                                </li>
                            );
                        })}
                    </ol>
                    {next && (
                        <p className="flex items-center gap-2 border-l border-border pl-3 text-[12.5px] text-muted-foreground">
                            <span>
                                <span className="font-medium text-foreground">Next:</span> {next.text}
                            </span>
                            {next.action && (
                                <Link href={next.action.href} className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
                                    {next.action.label}
                                    <ArrowRight className="h-3 w-3" />
                                </Link>
                            )}
                        </p>
                    )}
                </div>
            </div>
            {/* Holds the bar's height in the page flow so content starts below it. */}
            <div aria-hidden className="h-11" />
        </>
    );
}
