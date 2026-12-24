import type { ReactNode } from "react";
import Link from "next/link";
import { periodText } from "./channelReportCopy";

// What replies said over eight weeks, in counts (apps/api/src/modules/growth/replyMood.ts, docs/product/METRICS.md).

const GROUPS = [
    { key: "interested", label: "Interested" },
    { key: "question", label: "Question" },
    { key: "notInterested", label: "Not interested" },
    { key: "askedToStop", label: "Asked to stop" },
    { key: "notRead", label: "Not read by AI" },
] as const;
type Counts = Record<(typeof GROUPS)[number]["key"], number>;
/** Newest first. Weeks from before the team's first lead are not in the list. */
export type ReplyMoodWeek = { from: string; to: string; soFar: boolean; counts: Counts; total: number; away: number; rates: Counts | null };

const WEEKS = 8;
// Seven columns do not fit on a phone. There the week is a line of its own above its counts, and the table takes most of
// the card's side padding.
const WEEK_COLUMN = "px-2 font-medium max-md:hidden";
const CELL = "px-0.5 text-right md:px-2";

const shown = (value: number) => value.toLocaleString("en-US");

export function ReplyMood({ weeks }: { weeks: ReplyMoodWeek[] }) {
    const away = weeks.reduce((sum, week) => sum + week.away, 0);
    if (weeks.length === 0) return <Empty>These weeks are from before your first lead, so there was nobody to reply.</Empty>;

    return (
        <div className="space-y-4 text-sm text-muted-foreground">
            <p>
                What people wrote back, as read by AI. This counts every message, and only email, Instagram and Facebook messages. WhatsApp and
                LinkedIn replies are not in it. &ldquo;Leads who replied&rdquo; at the top counts each lead once and has those channels too, so the
                two can differ.
            </p>
            {weeks.every((week) => week.total === 0) ? <Empty>No replies in these weeks. They show up here once people write back.</Empty> : (
                <>
                    <div role="region" aria-label="Reply mood" tabIndex={0} className="overflow-x-auto max-md:-mx-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                        <table className="w-full border-collapse text-left">
                            <thead>
                                <tr className="text-xs">
                                    <th scope="col" className={`pb-2 align-bottom ${WEEK_COLUMN}`}>Week</th>
                                    {[...GROUPS.map(({ label }) => label), "Total"].map((label) => (
                                        <th key={label} scope="col" className={`pb-2 align-bottom font-medium ${CELL}`}>{label}</th>
                                    ))}
                                </tr>
                            </thead>
                            {weeks.map((week) => <WeekRows key={week.from} week={week} />)}
                        </table>
                    </div>
                    <p>
                        Shares are of the week&apos;s total. With under 20 replies there is not enough data for a rate. Not read by AI means it could
                        not tell what the reply says, or has not read it.
                    </p>
                    {weeks.length < WEEKS && <p>Weeks from before your first lead are not listed.</p>}
                </>
            )}
            {away > 0 && (
                <p>Left out: {shown(away)} automatic away {away === 1 ? "message" : "messages"} in {weeks.length === 1 ? "this week" : "these weeks"}.</p>
            )}
        </div>
    );
}

function WeekRows({ week }: { week: ReplyMoodWeek }) {
    const { counts, total, rates } = week;
    const name = <>{periodText(week)}{week.soFar && <Small>So far, not a whole week</Small>}</>;
    return (
        <tbody className="border-t border-border align-top text-foreground">
            <tr className="md:hidden">
                <th scope="rowgroup" colSpan={GROUPS.length + 1} className="px-3 pt-2.5 font-medium">{name}</th>
            </tr>
            <tr>
                <th scope="row" className={`py-2.5 ${WEEK_COLUMN}`}>{name}</th>
                {total === 0 ? <td colSpan={GROUPS.length + 1} className="px-3 py-2.5 text-muted-foreground max-md:pt-1 md:px-2">No replies</td> : (
                    <>
                        {GROUPS.map(({ key }) => (
                            <td key={key} className={`py-2.5 tabular-nums max-md:pt-1 ${CELL}`}>
                                {shown(counts[key])}
                                {rates && <Small>{rates[key]}%</Small>}
                            </td>
                        ))}
                        <td className={`py-2.5 font-medium tabular-nums max-md:pt-1 ${CELL}`}>{shown(total)}</td>
                    </>
                )}
            </tr>
        </tbody>
    );
}

function Small({ children }: { children: ReactNode }) {
    return <span className="block text-xs font-normal text-muted-foreground">{children}</span>;
}

function Empty({ children }: { children: ReactNode }) {
    return (
        <p className="rounded-lg border border-dashed border-border px-4 py-5 text-sm text-muted-foreground">
            {children} <Link href="/campaigns" className="text-primary hover:underline">Open campaigns</Link>
        </p>
    );
}
