"use client";

import Link from "next/link";
import useSWR from "swr";
import { Button } from "@/components/ui/button";
import { stageLabel } from "@/components/leads/StageBadge";
import { getBrowserApiUrl } from "@/lib/api/browserBase";
import { fetcher } from "@/lib/fetcher";
import { leadCount } from "../../leads/checks/GroupRow";

type Counts = { COLD: number; WARM: number; HOT: number };
type Preview = {
    rulesOn: boolean;
    now: Counts;
    then: Counts;
    moveCount: number;
    moves: { leadId: string; name: string | null; company: string | null; from: string; to: string; points: number; why: string }[];
    unknownOrigin: number;
};

export const PREVIEW_URL = getBrowserApiUrl("/lead-stages/preview");

const STAGES = ["COLD", "WARM", "HOT"] as const;
const TH = "px-3 py-2 text-left text-xs font-semibold text-muted-foreground";
const TD = "px-3 py-2 text-sm text-foreground";

/** What the points would change, read live. Nothing is moved by looking at it. */
export function StageRulesPreview() {
    const { data, error, mutate } = useSWR<Preview>(PREVIEW_URL, fetcher, { revalidateOnFocus: false });
    if (error) {
        return (
            <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
                The preview did not load.
                <Button variant="outline" size="sm" onClick={() => mutate()}>Try again</Button>
            </div>
        );
    }
    if (!data) return <p role="status" className="text-sm text-muted-foreground">Loading the preview…</p>;

    return (
        <section aria-label="Preview of scoring by points" className="space-y-3 rounded-xl border border-border p-4">
            <table>
                <thead><tr><td><span className="sr-only">Count</span></td>{STAGES.map((stage) => <th key={stage} scope="col" className={TH}>{stageLabel(stage)}</th>)}</tr></thead>
                <tbody>
                    {([["Now", data.now], ["With points", data.then]] as const).map(([label, counts]) => (
                        <tr key={label}>
                            <th scope="row" className={TH}>{label}</th>
                            {STAGES.map((stage) => <td key={stage} className={TD}>{counts[stage].toLocaleString()}</td>)}
                        </tr>
                    ))}
                </tbody>
            </table>

            <p className="text-sm font-medium text-foreground">
                {data.moveCount === 0 ? "No lead would move." : `${leadCount(data.moveCount)} ${data.rulesOn ? "will move at the next check" : "would move"}.`}
            </p>
            {data.moveCount > 0 ? (
                <p className="text-xs text-muted-foreground">
                    An AI check confirms every move up by points first, so fewer leads may move.
                    {data.moveCount > data.moves.length ? ` The first ${data.moves.length} are shown.` : null}
                </p>
            ) : null}
            {data.unknownOrigin > 0 ? (
                <p className="text-xs text-muted-foreground">
                    {leadCount(data.unknownOrigin)} {data.unknownOrigin === 1 ? "was set before reasons were recorded, so it stays where it is." : "were set before reasons were recorded, so they stay where they are."}
                </p>
            ) : null}

            {data.moves.length ? (
                <div className="max-h-96 overflow-auto">
                    <table className="min-w-full divide-y divide-border">
                        <thead><tr>{["Lead", "Company", "Move", "Points", "Why"].map((title) => <th key={title} scope="col" className={TH}>{title}</th>)}</tr></thead>
                        <tbody className="divide-y divide-border">
                            {data.moves.map((move) => (
                                <tr key={move.leadId}>
                                    <td className={TD}><Link href={`/leads/${move.leadId}`} className="font-medium text-primary hover:underline">{move.name ?? "Name unknown"}</Link></td>
                                    <td className={TD}>{move.company ?? "Unknown"}</td>
                                    <td className={`${TD} whitespace-nowrap`}>{stageLabel(move.from)} to {stageLabel(move.to)}</td>
                                    <td className={TD}>{move.points}</td>
                                    <td className={`${TD} min-w-56`}>{move.why}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            ) : null}
        </section>
    );
}
