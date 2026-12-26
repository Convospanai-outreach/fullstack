"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { LOST_NOTE_MAX, LOST_REASONS, lostReasonLabel } from "../../../../../packages/db/leadStage";

const fieldClass = "h-9 rounded-lg border border-border bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

type Saved = { reason: string | null; note: string | null };

/** Asks why a lead said no, after they are marked not interested. Optional: the outcome is already saved. */
export function LostReason({ saved, onSave }: {
    saved: Saved;
    onSave: (lost: { reason: string; note?: string }) => Promise<boolean>;
}) {
    // Only what the person changed, and the saved values they changed it from. Untouched, the form follows what is saved.
    const [edit, setEdit] = useState<{ reason: string; note: string; from: Saved } | null>(null);
    const [saving, setSaving] = useState(false);
    const reason = edit?.reason ?? saved.reason ?? "";
    const note = edit?.note ?? saved.note ?? "";
    const savedMeanwhile = !saving && edit && (edit.from.reason !== saved.reason || edit.from.note !== saved.note);
    const change = (next: { reason?: string; note?: string }) => setEdit({ reason, note, from: edit?.from ?? saved, ...next });

    const save = async (event: React.FormEvent) => {
        event.preventDefault();
        setSaving(true);
        if (await onSave({ reason, ...(reason === "OTHER" ? { note } : {}) })) setEdit(null);
        setSaving(false);
    };

    return (
        <form data-write onSubmit={save} className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/40 p-3">
            <label htmlFor="inbox-lost-reason" className="text-sm text-foreground">Why did they say no? (optional)</label>
            <select id="inbox-lost-reason" disabled={saving} value={reason} onChange={(event) => change({ reason: event.target.value })} className={fieldClass}>
                <option value="">Not given</option>
                {LOST_REASONS.map(({ code, label }) => <option key={code} value={code}>{label}</option>)}
            </select>
            {reason === "OTHER" && (
                <div className="w-full">
                    <label htmlFor="inbox-lost-note" className="mb-1.5 block text-xs font-medium text-muted-foreground">The reason, in a few words</label>
                    <input id="inbox-lost-note" disabled={saving} aria-describedby="inbox-lost-note-hint" type="text" maxLength={LOST_NOTE_MAX}
                        value={note} onChange={(event) => change({ note: event.target.value })} className={`${fieldClass} w-full`} />
                    <p id="inbox-lost-note-hint" className="mt-1.5 text-xs text-muted-foreground">Optional. Up to {LOST_NOTE_MAX} characters.</p>
                </div>
            )}
            <Button type="submit" size="sm" variant="outline" disabled={!reason || saving}>{saving ? "Saving..." : "Save reason"}</Button>
            {savedMeanwhile && (
                <p role="status" className="w-full text-xs text-muted-foreground">
                    Someone else saved “{lostReasonLabel(saved.reason) ?? "Not given"}” meanwhile. Saving replaces it.
                </p>
            )}
        </form>
    );
}
