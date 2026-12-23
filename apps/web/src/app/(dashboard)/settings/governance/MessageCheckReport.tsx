"use client";

import Link from "next/link";
import useSWR from "swr";
import { Button } from "@/components/ui/button";
import { getBrowserApiUrl } from "@/lib/api/browserBase";
import { fetcher } from "@/lib/fetcher";

const REASONS = {
    MADE_UP_NUMBER: "Number or link we do not have on file",
    PLACEHOLDER: "Unfilled placeholder",
    LENGTH: "Too long or too short",
    NO_EDITOR: "The AI editor did not review it",
    INVENTS_FACT: "May state a fact we do not know",
    READS_AS_PITCH: "Reads as a sales pitch",
    ASKS_TOO_MUCH: "Asks too much",
    NO_ANSWER: "The second check did not answer",
};
type Reason = keyof typeof REASONS;
type Report = {
    checksOn: boolean;
    ready: boolean;
    checked: number;
    held: number;
    reasons: { reason: Reason; count: number }[];
    samples: { leadId: string | null; name: string | null; channel: "EMAIL" | "LINKEDIN"; subject: string | null; text: string; reasons: Reason[]; at: string }[];
};

export const REPORT_URL = getBrowserApiUrl("/message-checks/report");

const TH = "px-3 py-2 text-left text-xs font-semibold text-muted-foreground";
const TD = "px-3 py-2 text-left align-top text-sm text-foreground";

/** What the check said about the AI messages of the last 30 days, also while the switch is off. */
export function MessageCheckReport() {
    const { data, error, mutate } = useSWR<Report>(REPORT_URL, fetcher, { revalidateOnFocus: false });
    if (error) {
        return (
            <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
                The report did not load.
                <Button variant="outline" size="sm" onClick={() => mutate()}>Try again</Button>
            </div>
        );
    }
    if (!data) return <p role="status" className="text-sm text-muted-foreground">Loading the report…</p>;

    return (
        <section aria-label="AI message checks, last 30 days" className="space-y-3 rounded-xl border border-border p-4">
            {!data.ready ? (
                <p className="text-sm text-foreground">
                    The second AI check is not set up on this server. Messages are only checked for placeholders, length and made-up numbers.
                    {data.checksOn ? " Every" : " If you turn this on, every"} AI message will wait in Approvals until it is set up.
                </p>
            ) : null}
            <p className="text-sm font-medium text-foreground">
                {data.checked === 0
                    ? "No AI message was checked in the last 30 days."
                    : `${data.held.toLocaleString()} of ${data.checked.toLocaleString()} AI ${data.checked === 1 ? "message" : "messages"} ${data.checksOn ? "did not pass the check" : "would have been held"} in the last 30 days.`}
            </p>
            {data.reasons.length ? (
                <ul className="space-y-1 text-sm text-foreground">
                    {data.reasons.map(({ reason, count }) => <li key={reason}>{REASONS[reason]}: {count.toLocaleString()}</li>)}
                </ul>
            ) : null}

            {data.samples.length ? (
                <div role="region" aria-label="Newest messages that did not pass" tabIndex={0} className="max-h-96 overflow-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60">
                    <table className="min-w-full divide-y divide-border">
                        <thead><tr>{["Lead", "Message", "Why"].map((title) => <th key={title} scope="col" className={TH}>{title}</th>)}</tr></thead>
                        <tbody className="divide-y divide-border">
                            {data.samples.map((sample, index) => (
                                <tr key={index}>
                                    <td className={`${TD} min-w-32`}>
                                        {sample.leadId ? <Link href={`/leads/${sample.leadId}`} className="font-medium text-primary hover:underline">{sample.name ?? "Name unknown"}</Link> : sample.name ?? "Name unknown"}
                                    </td>
                                    <td className={`${TD} min-w-72 wrap-anywhere`}>
                                        <p className="text-xs text-muted-foreground">{sample.channel === "EMAIL" ? "Email" : "LinkedIn"}</p>
                                        {sample.subject ? <p className="font-medium">{sample.subject}</p> : null}
                                        <p>{sample.text}</p>
                                    </td>
                                    <td className={`${TD} min-w-56`}>{sample.reasons.map((reason) => REASONS[reason]).join(", ")}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            ) : null}
        </section>
    );
}
