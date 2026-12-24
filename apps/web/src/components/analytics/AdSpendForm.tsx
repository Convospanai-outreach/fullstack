"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { confirmAction } from "@/components/ui/confirmAction";
import { amountText, fieldClass, reasonFrom, sendSpend, type SpendEntry, type SpendOptions } from "./adSpendCopy";

// Adds one spend entry, or edits the one it is given.

type Props = { options: SpendOptions; entry?: SpendEntry; onSaved: () => void; onCancel: () => void; children?: ReactNode };

export function AdSpendForm({ options, entry, onSaved, onCancel, children }: Props) {
    const [values, setValues] = useState({
        channel: entry?.channel ?? "",
        campaignName: entry?.campaignName ?? "",
        startDate: entry?.startDate ?? "",
        endDate: entry?.endDate ?? "",
        amount: entry ? (entry.amount / 100).toFixed(2) : "",
        currency: entry?.currency ?? options.currencies[0] ?? "",
    });
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const set = (key: keyof typeof values) => (event: { target: { value: string } }) => setValues({ ...values, [key]: event.target.value });

    const save = async (event: FormEvent) => {
        event.preventDefault();
        setBusy(true);
        setError(null);
        const send = (body: object) => sendSpend(entry ? "PATCH" : "POST", entry ? `/${encodeURIComponent(entry.id)}` : "", JSON.stringify(body));
        let answer = await send(values);
        let replaced: string | null = null;
        // Asks again when someone saved yet another amount in the meantime.
        while (answer.body?.["code"] === "SPEND_EXISTS") {
            const [before, after] = [amountText(answer.body["previousAmount"], values.currency), amountText(answer.body["amount"], values.currency)];
            if (!(await confirmAction(`${before} is already saved for this campaign and these dates. Replace it with ${after}?`, "Replace"))) {
                setBusy(false);
                return;
            }
            replaced = `Replaced ${before} with ${after}.`;
            answer = await send({ ...values, replaces: answer.body["previousAmount"] });
        }
        if (answer.ok) {
            const outcome = answer.body?.["outcome"];
            toast.success(outcome === "replace" && replaced ? replaced : outcome === "unchanged" ? "This spend was already saved. Nothing changed." : "Ad spend saved.");
        }
        setBusy(false);
        if (answer.ok) onSaved();
        else setError(reasonFrom(answer, "Could not save. This is usually temporary, so try again."));
    };

    return (
        <form onSubmit={save} className="space-y-4 rounded-lg border border-border p-4">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <Field label="Channel">
                    <ChannelSelect options={options} value={values.channel} onChange={set("channel")} />
                </Field>
                <Field label="Campaign name (optional)" hint="Leave empty for the channel's total. For cost by campaign, use the name in Ads Manager.">
                    <input className={fieldClass} value={values.campaignName} maxLength={500} onChange={set("campaignName")} />
                </Field>
                <div className="grid grid-cols-[minmax(0,1fr)_96px] gap-3">
                    <Field label="Amount">
                        <input className={fieldClass} value={values.amount} required inputMode="decimal" placeholder="1,234.50" onChange={set("amount")} />
                    </Field>
                    <Field label="Currency">
                        <CurrencySelect options={options} value={values.currency} onChange={set("currency")} />
                    </Field>
                </div>
                <Field label="Start date">
                    <input className={fieldClass} type="date" value={values.startDate} required onChange={set("startDate")} />
                </Field>
                <Field label="End date" hint="Both days are included.">
                    <input className={fieldClass} type="date" value={values.endDate} required onChange={set("endDate")} />
                </Field>
            </div>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <div className="flex flex-wrap items-center gap-2">
                <Button type="submit" size="sm" disabled={busy}>Save</Button>
                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onCancel}>Cancel</Button>
                {children}
            </div>
        </form>
    );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
    return (
        <label className="block space-y-1 text-sm">
            <span className="block font-medium text-foreground">{label}</span>
            {children}
            {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
        </label>
    );
}

type SelectProps = { options: SpendOptions; value: string; onChange: (event: { target: { value: string } }) => void };

export function ChannelSelect({ options, value, onChange }: SelectProps) {
    return (
        <select className={fieldClass} value={value} required onChange={onChange}>
            <option value="">Choose a channel</option>
            {options.channels.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
        </select>
    );
}

export function CurrencySelect({ options, value, onChange }: SelectProps) {
    return (
        <select className={fieldClass} value={value} required onChange={onChange}>
            {!value && <option value="">Choose</option>}
            {options.currencies.map((currency) => <option key={currency} value={currency}>{currency}</option>)}
        </select>
    );
}
