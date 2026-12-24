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
// On a phone the table scrolls sideways, so the week stays in view.
const WEEK_COLUMN = "min-w-[5.5rem] px-2 font-medium max-md:sticky max-md:left-0 max-md:bg-card";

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
                    <p className="text-xs md:hidden">Scroll the table sideways to see every column.</p>
                    <div role="region" aria-label="Reply mood" tabIndex={0} className="overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                        <table className="w-full border-collapse text-left">
                            <thead>
                                <tr className="text-xs">
                                    <th scope="col" className={`pb-2 align-bottom ${WEEK_COLUMN}`}>Week</th>
                                    {[...GROUPS.map(({ label }) => label), "Total"].map((label) => (
                                        <th key={label} scope="col" className="px-1.5 pb-2 text-right align-bottom font-medium">{label}</th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>{weeks.map((week) => <WeekRow key={week.from} week={week} />)}</tbody>
                        </table>
                    </div>
                    <p>
                        Shares are of the week&apos;s total. With under 20 replies there is not enough data for a rate. Not read by AI means it could
                        not tell what the reply says, or has not read it.
                    </p>
                </>
            )}
            {away > 0 && (
                <p>Left out: {shown(away)} automatic away {away === 1 ? "message" : "messages"} in the {weeks.length === 1 ? "week" : "weeks"} above.</p>
            )}
            {weeks.length < WEEKS && <p>Weeks from before your first lead are not listed.</p>}
        </div>
    );
}

function WeekRow({ week }: { week: ReplyMoodWeek }) {
    const { counts, total, rates } = week;
    return (
        <tr className="border-t border-border align-top text-foreground">
            <th scope="row" className={`py-2.5 ${WEEK_COLUMN}`}>
                {periodText(week)}
                {week.soFar && <Small>So far, not a whole week</Small>}
            </th>
            {total === 0 ? <td colSpan={GROUPS.length + 1} className="px-1.5 py-2.5 text-muted-foreground">No replies</td> : (
                <>
                    {GROUPS.map(({ key }) => (
                        <td key={key} className="px-1.5 py-2.5 text-right tabular-nums">
                            {shown(counts[key])}
                            {rates && <Small>{rates[key]}%</Small>}
                        </td>
                    ))}
                    <td className="px-1.5 py-2.5 text-right font-medium tabular-nums">{shown(total)}</td>
                </>
            )}
        </tr>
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
