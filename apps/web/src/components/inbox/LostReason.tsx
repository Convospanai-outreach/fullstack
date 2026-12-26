"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { LOST_NOTE_MAX, LOST_REASONS } from "../../../../../packages/db/leadStage";

const fieldClass = "h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

/** Asks why a lead said no, after they are marked not interested. Optional: the outcome is already saved. */
export function LostReason({ saved, onSave }: {
    saved: { reason: string | null; note: string | null };
    onSave: (lost: { reason: string; note?: string }) => Promise<void>;
}) {
    const [reason, setReason] = useState(saved.reason ?? "");
    const [note, setNote] = useState(saved.note ?? "");
    const [saving, setSaving] = useState(false);

    const save = async (event: React.FormEvent) => {
        event.preventDefault();
        setSaving(true);
        await onSave({ reason, ...(reason === "OTHER" ? { note } : {}) });
        setSaving(false);
    };

    return (
        <form data-write onSubmit={save} className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/40 p-3">
            <label htmlFor="inbox-lost-reason" className="text-sm text-foreground">Why did they say no? (optional)</label>
            <select id="inbox-lost-reason" value={reason} onChange={(event) => setReason(event.target.value)} className={fieldClass}>
                <option value="">Not given</option>
                {LOST_REASONS.map(({ code, label }) => <option key={code} value={code}>{label}</option>)}
            </select>
            {reason === "OTHER" && (
                <input id="inbox-lost-note" aria-label="The reason, in a few words" placeholder="In a few words" type="text" maxLength={LOST_NOTE_MAX}
                    value={note} onChange={(event) => setNote(event.target.value)} className={`${fieldClass} min-w-48 flex-1`} />
            )}
            <Button type="submit" size="sm" variant="outline" disabled={!reason || saving}>{saving ? "Saving..." : "Save reason"}</Button>
        </form>
    );
}
