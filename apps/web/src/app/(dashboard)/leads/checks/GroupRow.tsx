"use client";

import { useState } from "react";
import useSWR from "swr";
import { Button } from "@/components/ui/button";
import { getBrowserApiUrl } from "@/lib/api/browserBase";
import { fetcher } from "@/lib/fetcher";

export type Group = { icpId: string; audience: string; verdict: "REVIEW" | "REJECT"; label: string; count: number; engaged: number };
type GroupLead = { leadId: string; fullName: string | null; jobTitle: string | null; company: string | null; location: string | null; stage: string };
/** A decision on a whole group, or on one of its leads. null undoes it. */
export type Decide = (group: { icpId: string; audience: string; label: string; count: number; verdict?: Group["verdict"] }, decision: "PASS" | "REJECT" | null, lead?: GroupLead) => Promise<void>;

export const META = "break-words text-xs text-muted-foreground";
export const leadCount = (n: number) => `${n.toLocaleString()} ${n === 1 ? "lead" : "leads"}`;

/** The API lists this many groups, and leads of a group, unless asked for more (listLimit in leadCheckReport.ts). */
export const LISTED = 100;
export const listUrl = (path: string, query: Record<string, string>, limit: number) => {
    const params = new URLSearchParams(limit > LISTED ? { ...query, limit: String(limit) } : query).toString();
    return getBrowserApiUrl(params ? `${path}?${params}` : path);
};

type Props = { group: Group; saving: boolean; decide: Decide };

function GroupLeads({ group, saving, decide }: Props) {
    const [limit, setLimit] = useState(LISTED);
    const { data, error, mutate } = useSWR<{ total: number; leads: GroupLead[] }>(
        listUrl("/lead-checks/leads", { icpId: group.icpId, verdict: group.verdict, label: group.label }, limit), fetcher, { keepPreviousData: true });
    if (error) return <p role="alert" className="flex flex-wrap items-center gap-3 text-sm text-destructive">The leads did not load.<Button variant="outline" size="sm" onClick={() => mutate()}>Try again</Button></p>;
    if (!data) return <p role="status" className="text-sm text-muted-foreground">Loading…</p>;
    return (
        <div className="rounded-lg border border-border">
            {data.total > data.leads.length ? <p className={`${META} px-3 pt-3`}>First {data.leads.length} of {leadCount(data.total)}</p> : null}
            <ul className="divide-y divide-border">
                {data.leads.map((lead) => {
                    const name = lead.fullName ?? "Name unknown";
                    return (
                        <li key={lead.leadId} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2">
                            <div className="min-w-0 flex-1 basis-60">
                                <p className="break-words text-sm text-foreground">{name}</p>
                                <p className={META}>{[lead.jobTitle, lead.company, lead.location].filter(Boolean).join(", ")}</p>
                                {lead.stage === "WARM" || lead.stage === "HOT" ? <p className="text-xs font-medium text-foreground">Has shown interest</p> : null}
                            </div>
                            <div className="flex flex-wrap gap-2">
                                <Button variant="outline" size="sm" disabled={saving} aria-label={`Right person: ${name}`} onClick={() => decide(group, "PASS", lead)}>Right person</Button>
                                {group.verdict === "REVIEW" ? <Button variant="outline" size="sm" disabled={saving} aria-label={`Wrong person: ${name}`} onClick={() => decide(group, "REJECT", lead)}>Wrong person</Button> : null}
                            </div>
                        </li>
                    );
                })}
            </ul>
            {data.total > data.leads.length ? <div className="border-t border-border p-1"><Button variant="ghost" size="sm" onClick={() => setLimit(limit + LISTED)}>Show more leads</Button></div> : null}
        </div>
    );
}

export function GroupRow({ group, showAudience, saving, decide }: Props & { showAudience: boolean }) {
    const [open, setOpen] = useState(false);
    const name = showAudience ? `${group.label}, ${group.audience}` : group.label;
    return (
        <li className="space-y-3 px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex-1 basis-60">
                    <p className="break-words text-sm font-medium text-foreground">{group.label}</p>
                    <p className={META}>
                        {showAudience ? `${group.audience} · ` : null}{leadCount(group.count)}
                        {group.engaged ? <> · <span className="font-medium text-foreground">{group.engaged.toLocaleString()} {group.engaged === 1 ? "has" : "have"} shown interest</span></> : null}
                    </p>
                </div>
                <div className="flex flex-wrap gap-1">
                    <Button variant="ghost" size="sm" aria-expanded={open} aria-label={`See leads: ${name}`} onClick={() => setOpen(!open)}>See leads</Button>
                    <Button variant="outline" size="sm" disabled={saving} aria-label={`Right people: ${name}`} onClick={() => decide(group, "PASS")}>Right people</Button>
                    {group.verdict === "REVIEW" ? <Button variant="outline" size="sm" disabled={saving} aria-label={`Wrong people: ${name}`} onClick={() => decide(group, "REJECT")}>Wrong people</Button> : null}
                </div>
            </div>
            {open ? <GroupLeads group={group} saving={saving} decide={decide} /> : null}
        </li>
    );
}
