"use client";

import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { ChannelSelect, CurrencySelect, Field } from "./AdSpendForm";
import { amountText, datesText, fieldClass, reasonFrom, sendSpend, type SpendOptions, type SpendValues } from "./adSpendCopy";

// Imports spend from a CSV: choose a file, read what each row would do, then save. The server checks the file again on save.

type Need = "channel" | "currency";
type Line = { rows: number[]; spend: SpendValues & { amount: number }; outcome: "add" | "replace" | "unchanged"; previousAmount?: number };
type Plan = { needs: Need[]; lines: Line[]; refused: Array<{ row: number; reason: string }>; saved: boolean; seen: string };

const MAX_REQUEST_BYTES = 1_000_000; // the API takes requests up to 1 MiB
const TOO_LARGE = "The file is too large. The most is about 1 MB, so split it and import the parts.";

export function AdSpendImport({ options, onSaved, onClose, children }: { options: SpendOptions; onSaved: () => void; onClose: () => void; children?: ReactNode }) {
    const [csv, setCsv] = useState<string | null>(null);
    const [needs, setNeeds] = useState<Need[]>([]);
    const [picked, setPicked] = useState<{ channel?: string; currency?: string }>({});
    const [plan, setPlan] = useState<Plan | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [canRetry, setCanRetry] = useState(false);

    const send = async (file: string, picks: typeof picked, seen?: string) => {
        setError(null);
        const body = JSON.stringify({ csv: file, ...picks, seen });
        if (new Blob([body]).size > MAX_REQUEST_BYTES) return setError(TOO_LARGE);
        setBusy(true);
        const answer = await sendSpend("POST", "/import", body);
        setBusy(false);
        const result = answer.body as Plan | null;
        // A 4xx answer means the file is wrong, and sending it again would not help.
        setCanRetry(answer.status < 400 || answer.status >= 500);
        if (!answer.ok || !result) {
            return setError(answer.status === 413 ? TOO_LARGE : reasonFrom(answer, `Could not ${seen ? "save" : "check"} the file. This is usually temporary, so try again.`));
        }
        if (result.needs.length > 0) return setNeeds(result.needs);
        // Every row the person approved is saved already: an earlier save went through and its answer was lost.
        const alreadySaved = new Set(result.lines.filter(({ outcome }) => outcome === "unchanged").map(({ rows }) => rows[0]));
        const allThere = !!plan && plan.lines.every(({ rows }) => alreadySaved.has(rows[0]));
        const isSaved = result.saved || (!!seen && allThere);
        setPlan({ ...result, saved: isSaved });
        if (!seen) return;
        if (isSaved) onSaved();
        else setError("The saved spend changed after you checked this file, so nothing was saved. Look at the rows again, then save.");
    };

    const choose = async (file: File | undefined) => {
        setPlan(null);
        setNeeds([]);
        setPicked({});
        setError(null);
        setCanRetry(false);
        setCsv(null);
        if (!file) return;
        const text = await file.text().catch(() => null);
        if (text === null) return setError("The file could not be opened.");
        setCsv(text);
        await send(text, {});
    };
    const pick = (key: Need) => (event: { target: { value: string } }) => {
        setPicked({ ...picked, [key]: event.target.value });
        setPlan(null);
    };

    const count = (outcome: Line["outcome"]) => plan?.lines.filter((line) => line.outcome === outcome).length ?? 0;
    const toSave = count("add") + count("replace");

    return (
        <div className="space-y-4 rounded-lg border border-border p-4">
            {!plan?.saved && (
                <Field
                    label="CSV file"
                    hint="An Ads Manager export, or a file with the columns channel, campaign, start date, end date, amount and currency. Dates as YYYY-MM-DD. Up to 5,000 rows or about 1 MB."
                >
                    <input className={fieldClass} type="file" accept=".csv,text/csv" disabled={busy} onChange={(event) => choose(event.target.files?.[0])} />
                </Field>
            )}

            {needs.length > 0 && !plan?.saved && (
                <div className="space-y-3">
                    <p className="text-sm text-foreground">The file does not say the {needs.join(" and ")}. Choose {needs.length > 1 ? "them" : "it"} here.</p>
                    <fieldset disabled={busy} className="grid min-w-0 gap-4 sm:grid-cols-2">
                        {needs.includes("channel") && <Field label="Channel"><ChannelSelect options={options} value={picked.channel ?? ""} onChange={pick("channel")} /></Field>}
                        {needs.includes("currency") && <Field label="Currency"><CurrencySelect options={options} value={picked.currency ?? ""} onChange={pick("currency")} /></Field>}
                    </fieldset>
                </div>
            )}

            {busy && <p role="status" className="text-sm text-muted-foreground">Working on the file...</p>}
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

            {plan && (
                <>
                    <p role="status" className="text-sm font-medium text-foreground">
                        {plan.saved ? "Saved: " : ""}{count("add")} new, {count("replace")} replaced, {count("unchanged")} already saved, {plan.refused.length} refused.
                    </p>
                    {plan.refused.length > 0 && (
                        <Rows title="Refused rows" headers={["Row", "Why"]}>
                            {plan.refused.map(({ row, reason }) => (
                                <tr key={row} className="border-t border-border align-top">
                                    <th scope="row" className="py-2 pr-4 text-left font-medium tabular-nums">{row}</th>
                                    <td className="py-2">{reason}</td>
                                </tr>
                            ))}
                        </Rows>
                    )}
                    {plan.lines.length > 0 && !plan.saved && (
                        <Rows title="Rows that pass" headers={["Row", "Channel and campaign", "Dates", "Amount", "What happens"]}>
                            {plan.lines.map(({ rows, spend, outcome, previousAmount }) => (
                                <tr key={rows[0]} className="border-t border-border align-top">
                                    <th scope="row" className="py-2 pr-4 text-left font-medium tabular-nums">{rows.join(", ")}</th>
                                    <td className="min-w-[160px] py-2 pr-4">
                                        {options.channels.find(({ key }) => key === spend.channel)?.label ?? spend.channel}
                                        <span className="block text-xs text-muted-foreground">{spend.campaignName || "No campaign name"}</span>
                                    </td>
                                    <td className="min-w-[120px] py-2 pr-4">{datesText(spend)}</td>
                                    <td className="whitespace-nowrap py-2 pr-4 tabular-nums">{amountText(spend.amount, spend.currency)}</td>
                                    <td className="min-w-[120px] py-2">
                                        {outcome === "add" ? "New" : outcome === "unchanged" ? "Already saved" : `Replaces ${amountText(previousAmount ?? 0, spend.currency)}`}
                                        {rows.length > 1 && ", rows added together"}
                                    </td>
                                </tr>
                            ))}
                        </Rows>
                    )}
                    {toSave === 0 && !plan.saved && <p className="text-sm text-muted-foreground">There is nothing new to save in this file.</p>}
                </>
            )}

            <div className="flex flex-wrap items-center gap-2">
                {plan?.saved ? <Button type="button" size="sm" onClick={onClose}>Done</Button> : (
                    <>
                        {csv !== null && (needs.length > 0 || canRetry) && !plan && (
                            <Button type="button" size="sm" disabled={busy || needs.some((need) => !picked[need])} onClick={() => send(csv, picked)}>Check the file</Button>
                        )}
                        {csv !== null && plan && toSave > 0 && (
                            <Button type="button" size="sm" disabled={busy} onClick={() => send(csv, picked, plan.seen)}>Save {toSave.toLocaleString("en-US")} {toSave === 1 ? "entry" : "entries"}</Button>
                        )}
                        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
                        {children}
                    </>
                )}
            </div>
        </div>
    );
}

function Rows({ title, headers, children }: { title: string; headers: string[]; children: ReactNode }) {
    return (
        <div>
            <h3 className="mb-2 text-sm font-medium">{title}</h3>
            <div tabIndex={0} role="region" aria-label={title} className="max-h-72 overflow-auto rounded-md border border-border px-3">
                <table className="w-full border-collapse text-left text-sm">
                    <thead>
                        <tr className="text-xs text-muted-foreground">{headers.map((header) => <th key={header} scope="col" className="py-2 pr-4 font-medium">{header}</th>)}</tr>
                    </thead>
                    <tbody>{children}</tbody>
                </table>
            </div>
        </div>
    );
}
