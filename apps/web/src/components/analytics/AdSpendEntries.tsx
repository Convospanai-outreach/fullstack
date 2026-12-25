"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { confirmAction } from "@/components/ui/confirmAction";
import { AdSpendForm } from "./AdSpendForm";
import { SPEND_URL, amountText, datesText, reasonFrom, sendSpend, type SpendEntry, type SpendOptions } from "./adSpendCopy";

// Every spend entry of the team, newest first, whatever dates the page shows. `version` changes when spend was saved elsewhere.

export function AdSpendEntries({ options, canEdit, version, onChanged }: { options: SpendOptions; canEdit: boolean; version: number; onChanged: () => void }) {
    const [entries, setEntries] = useState<SpendEntry[]>([]);
    const [total, setTotal] = useState<number | null>(null);
    const [skip, setSkip] = useState(0);
    const [attempt, setAttempt] = useState(0);
    const [failed, setFailed] = useState(false);
    const [editing, setEditing] = useState<string | null>(null);

    useEffect(() => { setSkip(0); }, [version]);

    useEffect(() => {
        const ctrl = new AbortController();
        setFailed(false);
        fetch(`${SPEND_URL}/entries?skip=${skip}`, { signal: ctrl.signal })
            .then(async (res) => {
                const body = await res.json();
                if (ctrl.signal.aborted) return;
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                setEntries((current) => (skip === 0 ? body.entries : [...current.slice(0, skip), ...body.entries]));
                setTotal(body.total);
            })
            .catch(() => { if (!ctrl.signal.aborted) setFailed(true); });
        return () => ctrl.abort();
    }, [skip, version, attempt]);

    const labelOf = (key: string) => options.channels.find((channel) => channel.key === key)?.label ?? key;
    const nameOf = (entry: SpendEntry) =>
        `${amountText(entry.amount, entry.currency)} for ${[labelOf(entry.channel), entry.campaignName, datesText(entry)].filter(Boolean).join(", ")}`;
    const remove = async (entry: SpendEntry) => {
        if (!(await confirmAction(`Delete ${nameOf(entry)}? This can't be undone.`, "Delete"))) return;
        const answer = await sendSpend("DELETE", `/${encodeURIComponent(entry.id)}`);
        if (!answer.ok) {
            toast.error(reasonFrom(answer, "Could not delete. This is usually temporary, so try again."));
            return;
        }
        toast.success("Deleted.");
        onChanged();
    };

    return (
        <div className="space-y-3">
            <ul className="divide-y divide-border border-y border-border">
                {entries.map((entry) => (
                    <li key={entry.id} className="py-3 text-sm">
                        {editing === entry.id ? (
                            <AdSpendForm options={options} entry={entry} onCancel={() => setEditing(null)} onSaved={() => { setEditing(null); onChanged(); }} />
                        ) : (
                            <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
                                <div className="min-w-0">
                                    <p className="break-words text-foreground">{labelOf(entry.channel)}{entry.campaignName && `, ${entry.campaignName}`}</p>
                                    <p className="text-xs text-muted-foreground">{datesText(entry)}</p>
                                </div>
                                <div className="flex items-center gap-2">
                                    <span className="mr-2 tabular-nums text-foreground">{amountText(entry.amount, entry.currency)}</span>
                                    {canEdit && (
                                        <>
                                            <Button data-write size="sm" variant="ghost" aria-label={`Edit ${nameOf(entry)}`} onClick={() => setEditing(entry.id)}>Edit</Button>
                                            <Button size="sm" variant="ghost" aria-label={`Delete ${nameOf(entry)}`} onClick={() => remove(entry)}>Delete</Button>
                                        </>
                                    )}
                                </div>
                            </div>
                        )}
                    </li>
                ))}
            </ul>
            {failed ? (
                <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
                    <p className="text-destructive">Could not load the entries.</p>
                    <p className="text-muted-foreground">This is usually temporary.</p>
                    <Button size="sm" variant="outline" onClick={() => setAttempt(attempt + 1)}>Retry</Button>
                </div>
            ) : total === null ? <p className="text-sm text-muted-foreground">Loading entries...</p>
                : entries.length < total && <Button size="sm" variant="outline" onClick={() => setSkip(entries.length)}>Show more</Button>}
        </div>
    );
}
