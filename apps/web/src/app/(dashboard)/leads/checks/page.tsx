"use client";

import { useState } from "react";
import useSWR from "swr";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { GlassCard } from "@/components/ui/GlassCard";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { getBrowserApiUrl } from "@/lib/api/browserBase";
import { fetcher } from "@/lib/fetcher";

// What the lead check would do with the team's leads (apps/api modules/lead-check). Read only: it is here
// to judge the rules on real leads before they are allowed to block anything.

type Report = {
    audiences: { id: string; name: string }[];
    verdicts: { verdict: string; count: number }[];
    reasons: { verdict: string; label: string; count: number }[];
    sample: { id: string; jobTitle: string | null; company: string | null; location: string | null; verdict: string; label: string }[];
};

const VERDICTS: Record<string, { label: string; variant: NonNullable<BadgeProps["variant"]> }> = {
    PASS: { label: "Pass", variant: "success" },
    REVIEW: { label: "Review", variant: "warning" },
    REJECT: { label: "Reject", variant: "danger" },
    WAITING: { label: "Waiting for Jev", variant: "info" },
    NOT_READY: { label: "Audience not ready", variant: "secondary" },
    NOT_CHECKED: { label: "Not checked yet", variant: "outline" },
};

function Verdict({ verdict }: { verdict: string }) {
    const { label, variant } = VERDICTS[verdict] ?? { label: verdict, variant: "outline" as const };
    // The badge's own text colour is too pale to read at this size (Review: 2.7 to 1 in light mode, 4.5 is needed).
    return <Badge variant={variant} className="text-foreground">{label}</Badge>;
}

const TH = "px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-foreground";
const TD = "px-4 py-3 text-sm text-foreground";

export default function LeadChecksPage() {
    const [icpId, setIcpId] = useState("");
    const { data, error, isLoading } = useSWR<Report>(getBrowserApiUrl(`/lead-checks${icpId ? `?icpId=${encodeURIComponent(icpId)}` : ""}`), fetcher, { keepPreviousData: true });

    return (
        <div className="space-y-6" aria-busy={isLoading}>
            <SectionHeader title="Lead check" subtitle="Is each lead the right person for the audience of its campaign?" />
            <p className="rounded-lg border border-info/30 bg-info/10 px-4 py-3 text-sm font-medium text-foreground">Test run. Nothing is blocked yet.</p>

            {error ? (
                <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-destructive">The lead check did not load. Reload the page to try again.</div>
            ) : !data ? (
                <p role="status" className="text-sm text-muted-foreground">Loading…</p>
            ) : (
                <>
                    {data.audiences.length > 1 ? (
                        <div>
                            <label htmlFor="audience" className="mb-1 block text-xs font-semibold uppercase tracking-wider text-muted-foreground">Audience</label>
                            <select
                                id="audience"
                                value={icpId}
                                onChange={(e) => setIcpId(e.target.value)}
                                className="rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground shadow-sm focus:outline-none focus:ring-2 focus:ring-primary"
                            >
                                <option value="">All audiences</option>
                                {data.audiences.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                            </select>
                        </div>
                    ) : null}

                    {data.verdicts.length === 0 ? (
                        <GlassCard>
                            <p className="text-sm text-muted-foreground">No leads to check yet. Leads are checked once they are in a campaign that has an audience.</p>
                        </GlassCard>
                    ) : (
                        <>
                            <div className="flex flex-wrap gap-4">
                                {data.verdicts.map((v) => (
                                    <GlassCard key={v.verdict} className="min-w-36 space-y-2 p-4">
                                        <Verdict verdict={v.verdict} />
                                        <p className="text-2xl font-semibold text-foreground">{v.count.toLocaleString()}</p>
                                    </GlassCard>
                                ))}
                            </div>

                            {data.reasons.length ? <section className="glass overflow-x-auto" aria-labelledby="reasons">
                                <h2 id="reasons" className="px-4 pt-4 text-lg font-semibold">Why, most common first</h2>
                                <table className="min-w-full divide-y divide-border">
                                    <thead><tr><th scope="col" className={TH}>Reason</th><th scope="col" className={TH}>Verdict</th><th scope="col" className={TH}>Leads</th></tr></thead>
                                    <tbody className="divide-y divide-border">
                                        {data.reasons.map((r) => (
                                            <tr key={`${r.verdict} ${r.label}`}><td className={TD}>{r.label}</td><td className={TD}><Verdict verdict={r.verdict} /></td><td className={TD}>{r.count.toLocaleString()}</td></tr>
                                        ))}
                                    </tbody>
                                </table>
                            </section> : null}

                            {data.sample.length ? <section className="glass overflow-x-auto" aria-labelledby="sample">
                                <h2 id="sample" className="px-4 pt-4 text-lg font-semibold">Leads picked at random</h2>
                                <p className="px-4 pb-2 text-sm text-muted-foreground">Read these and see whether you agree. The same leads show each time.</p>
                                <table className="min-w-full divide-y divide-border">
                                    <thead><tr><th scope="col" className={TH}>Job title</th><th scope="col" className={TH}>Company</th><th scope="col" className={TH}>Location</th><th scope="col" className={TH}>Verdict</th><th scope="col" className={TH}>Reason</th></tr></thead>
                                    <tbody className="divide-y divide-border">
                                        {data.sample.map((s) => (
                                            <tr key={s.id}>
                                                <td className={TD}>{s.jobTitle ?? "Unknown"}</td>
                                                <td className={TD}>{s.company ?? "Unknown"}</td>
                                                <td className={TD}>{s.location ?? "Unknown"}</td>
                                                <td className={TD}><Verdict verdict={s.verdict} /></td>
                                                <td className={TD}>{s.label}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </section> : null}
                        </>
                    )}
                </>
            )}
        </div>
    );
}
