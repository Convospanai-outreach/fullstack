"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { IntentBadge } from "@/components/leads/IntentBadge";
import { LeadStepDots, type LeadStepSummary } from "@/components/leads/LeadStepDots";
import { getBrowserApiBase } from "@/lib/api/browserBase";
import { websiteSigns } from "@/components/leads/NetjanaIntelCard";

export interface SelectableLead {
    id: string;
    fullName: string | null;
    email: string | null;
    company: string | null;
    status: string | null;
    intentScore: number | null;
    dwellTimeMinutes?: number | null;
    emailClicks?: number | null;
    socialMentions?: number | null;
    icpFitScore?: number | null;
    /** Fit raised by intent, and how many of the ICP's parts the fit could check. */
    priority?: number | null;
    fitKnown?: number | null;
    fitSpecified?: number | null;
    jobTitle?: string | null;
    location?: string | null;
    domain?: string | null;
    enrichedData?: unknown;
}

type Campaign = { id: string; name: string };

function displayLeadStatus(status?: string | null) {
    if (!status) return "NEW STATE";
    const labels: Record<string, string> = {
        NEW: "NEW LEAD",
        enriched: "ENRICHED",
        ENRICHED: "ENRICHED",
        CONTACTED: "CONTACTED",
        CONNECTED: "ENGAGED",
        REPLIED: "POS REPLY",
        CONVERTED: "CONVERTED",
        LOST: "LOST",
        STOPPED: "STOPPED",
    };
    return labels[status] ?? status.toUpperCase();
}

export default function LeadsSelectionGrid({ leads }: { leads: SelectableLead[] }) {
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [campaigns, setCampaigns] = useState<Campaign[]>([]);
    const [campaignId, setCampaignId] = useState("");
    const [assigning, setAssigning] = useState(false);
    const [workflows, setWorkflows] = useState<Record<string, LeadStepSummary[]>>({});

    // One request for every card on the page (the page shows at most 100 leads, the endpoint's limit).
    const leadIds = leads.map((lead) => lead.id).join(",");
    useEffect(() => {
        if (!leadIds) return;
        let cancelled = false;
        fetch(`${getBrowserApiBase()}/leads/workflow?ids=${leadIds}`, { cache: "no-store" })
            .then((res) => (res.ok ? res.json() : null))
            .then((json) => {
                if (!cancelled && json?.data) setWorkflows(json.data);
            })
            .catch(() => undefined);
        return () => {
            cancelled = true;
        };
    }, [leadIds]);

    useEffect(() => {
        if (selected.size === 0 || campaigns.length > 0) return;
        fetch("/api/campaigns")
            .then((res) => res.json())
            .then((data) => setCampaigns(Array.isArray(data) ? data.map((c: any) => ({ id: c.id, name: c.name })) : []))
            .catch(() => setCampaigns([]));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selected.size]);

    const selectedCount = selected.size;

    function toggle(id: string) {
        setSelected((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    }

    async function handleAssign() {
        if (!campaignId || selectedCount === 0) return;
        setAssigning(true);
        try {
            const res = await fetch(`/api/campaigns/${campaignId}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ leadIds: Array.from(selected) }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || "Failed to add leads to campaign");
            toast.success(`Added ${selectedCount} lead${selectedCount === 1 ? "" : "s"} to campaign`);
            setSelected(new Set());
            setCampaignId("");
        } catch (err: any) {
            toast.error(err.message || "Failed to add leads to campaign");
        } finally {
            setAssigning(false);
        }
    }

    const grid = useMemo(
        () => (
            <div className="overflow-x-auto rounded-lg border bg-card text-card-foreground">
                <table className="w-full min-w-[820px] text-sm">
                    <thead className="text-left text-xs text-muted-foreground">
                        <tr className="border-b border-border">
                            <th scope="col" className="w-10 p-3"><span className="sr-only">Select</span></th>
                            {["Lead", "Company", "Location", "Fit and intent", "Website signs", "Status"].map((title) => (
                                <th key={title} scope="col" className="p-3 font-medium">{title}</th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {leads.map((lead) => {
                            const isSelected = selected.has(lead.id);
                            const signs = websiteSigns(lead);
                            return (
                                <tr key={lead.id} className={`border-b border-border last:border-0 align-top ${isSelected ? "bg-primary/5" : "hover:bg-muted/50"}`}>
                                    <td className="p-3">
                                        <input
                                            type="checkbox"
                                            checked={isSelected}
                                            onChange={() => toggle(lead.id)}
                                            className="h-4 w-4 rounded border-input"
                                            aria-label={`Select ${lead.fullName || lead.email || "lead"}`}
                                        />
                                    </td>
                                    <td className="p-3 max-w-[240px]">
                                        <Link href={`/leads/${lead.id}`} className="font-semibold text-foreground hover:text-primary">
                                            {lead.fullName || "Unnamed Lead"}
                                        </Link>
                                        {lead.jobTitle && <p className="truncate text-xs text-foreground/70">{lead.jobTitle}</p>}
                                        <p className="truncate text-xs text-muted-foreground">{lead.email}</p>
                                    </td>
                                    <td className="p-3 max-w-[200px]">
                                        <p className="truncate">{lead.company || "Independent"}</p>
                                        {workflows[lead.id] && <LeadStepDots steps={workflows[lead.id]} />}
                                    </td>
                                    <td className="p-3 max-w-[160px]"><p className="truncate">{lead.location}</p></td>
                                    <td className="p-3">
                                        <div className="flex flex-col items-start gap-1">
                                            <IntentBadge
                                                intentScore={lead.intentScore}
                                                dwellTimeMinutes={lead.dwellTimeMinutes}
                                                emailClicks={lead.emailClicks}
                                                socialMentions={lead.socialMentions}
                                            />
                                            {lead.icpFitScore != null && (
                                                <span
                                                    className={`text-[10px] px-2 py-0.5 rounded-full font-medium border uppercase tracking-wider ${
                                                        lead.icpFitScore >= 70
                                                            ? "text-success border-success/25 bg-success/5"
                                                            : lead.icpFitScore >= 40
                                                              ? "text-warning border-warning/25 bg-warning/5"
                                                              : "text-muted-foreground border-border bg-muted"
                                                    }`}
                                                    title={lead.fitSpecified ? `ICP fit over ${lead.fitKnown} of ${lead.fitSpecified} parts that could be checked` : "ICP fit"}
                                                >
                                                    Fit · {lead.icpFitScore}%{lead.fitSpecified ? ` · ${lead.fitKnown}/${lead.fitSpecified}` : ""}
                                                </span>
                                            )}
                                            {lead.priority != null && (
                                                <span className="text-[10px] px-2 py-0.5 rounded-full font-medium border uppercase tracking-wider text-foreground border-border">
                                                    Priority · {lead.priority}
                                                </span>
                                            )}
                                        </div>
                                    </td>
                                    <td className="p-3 max-w-[200px] text-xs">
                                        {signs.found.length ? signs.found.map((s) => s.label).join(", ") : <span className="text-muted-foreground">{signs.note}</span>}
                                    </td>
                                    <td className="p-3">
                                        <span className="text-[10px] px-2 py-0.5 rounded-full font-medium border uppercase tracking-wider bg-muted text-muted-foreground whitespace-nowrap">
                                            {displayLeadStatus(lead.status)}
                                        </span>
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
        ),
        [leads, selected, workflows]
    );

    return (
        <div className="space-y-4 pb-20">
            {grid}
            {selectedCount > 0 && (
                <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 flex items-center gap-3 rounded-lg border bg-card text-card-foreground shadow-lg px-5 py-3">
                    <span className="text-xs font-semibold text-foreground">{selectedCount} selected</span>
                    <select
                        value={campaignId}
                        onChange={(e) => setCampaignId(e.target.value)}
                        className="bg-card border border-input rounded-md px-2 py-1.5 text-xs text-foreground outline-none"
                    >
                        <option value="">Select a campaign...</option>
                        {campaigns.map((c) => (
                            <option key={c.id} value={c.id}>{c.name}</option>
                        ))}
                    </select>
                    <button
                        type="button"
                        onClick={handleAssign}
                        disabled={!campaignId || assigning}
                        className="h-8 bg-primary text-primary-foreground hover:bg-primary/90 px-3 text-xs font-medium rounded-md transition-colors flex items-center gap-2 disabled:opacity-50"
                    >
                        {assigning && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        Add to campaign
                    </button>
                    <button
                        type="button"
                        onClick={() => setSelected(new Set())}
                        className="text-xs text-muted-foreground hover:text-foreground"
                    >
                        Clear
                    </button>
                </div>
            )}
        </div>
    );
}
