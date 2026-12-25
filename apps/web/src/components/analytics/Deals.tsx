import type { ReactNode } from "react";
import Link from "next/link";
import { periodText } from "./channelReportCopy";

// Closed and stalled deals (apps/api/src/modules/growth/deals.ts, docs/product/METRICS.md).

type Closed = {
    from: string;
    to: string;
    won: number;
    lost: number;
    winRate: number | null;
    reasons: Array<{ key: string; label: string; count: number }>;
    medianDaysToWin: number | null;
    undated: { won: number; lost: number };
};
type Stalled = { count: number; value: number; withoutValue: number; longest: Array<{ id: string; name: string; days: number; value: number | null }> };
/** `closed` is null for weeks from before the team's first lead, `stalled` for an older week. */
export type DealsData = { closed: Closed | null; stalled: Stalled | null };

const shown = (value: number) => value.toLocaleString("en-US");
const counted = (count: number, one: string, many: string) => `${shown(count)} ${count === 1 ? one : many}`;
const daysText = (days: number) => (days < 1 ? "Under 1 day" : counted(Math.round(days), "day", "days"));

export function Deals({ deals: { closed, stalled } }: { deals: DealsData }) {
    return (
        <div className="space-y-6 text-sm text-muted-foreground">
            <p>
                A deal is a lead that became hot, has a meeting or was won. Everyone else is only a lead, so a cold lead who says no does not lower
                the win rate.
            </p>
            <Part title="Closed deals">
                {closed ? <ClosedDeals closed={closed} /> : <Empty>This week is from before your first lead, so there were no deals to close.</Empty>}
            </Part>
            <Part title="Stalled now">
                {stalled ? <StalledDeals stalled={stalled} /> : (
                    <p>Stalled deals are about today, so they are shown only for the last full week and the week so far.</p>
                )}
            </Part>
        </div>
    );
}

function ClosedDeals({ closed }: { closed: Closed }) {
    const { won, lost, winRate, reasons, medianDaysToWin, undated } = closed;
    const leftOut = [undated.won > 0 && counted(undated.won, "win", "wins"), undated.lost > 0 && counted(undated.lost, "loss", "losses")].filter(Boolean);
    return (
        <>
            <p>{periodText(closed)}, India time. This covers up to 13 weeks, because one week seldom has enough closed deals.</p>
            {won + lost === 0 ? <Empty>No deals were won or lost in these weeks.</Empty> : (
                <>
                    <dl className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                        <Fact label="Won" value={shown(won)} />
                        <Fact label="Lost" value={shown(lost)} />
                        <Fact label="Win rate" value={winRate === null ? null : `${winRate}%`} note={winRate === null ? "Shown from 20 closed deals" : "Of deals won or lost"} />
                        <Fact
                            label="Median time to win"
                            value={medianDaysToWin === null ? null : daysText(medianDaysToWin)}
                            note={medianDaysToWin === null ? "Shown from 5 wins" : "From new lead to won"}
                        />
                    </dl>
                    {reasons.length > 0 && (
                        <table className="w-full max-w-md border-collapse text-left">
                            <thead>
                                <tr className="text-xs">
                                    <th scope="col" className="pb-2 font-medium">Why deals were lost</th>
                                    <th scope="col" className="pb-2 text-right font-medium">Deals</th>
                                </tr>
                            </thead>
                            <tbody className="text-foreground">
                                {reasons.map(({ key, label, count }) => (
                                    <tr key={key} className="border-t border-border">
                                        <th scope="row" className="py-2 font-normal">{label}</th>
                                        <td className="py-2 text-right tabular-nums">{shown(count)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    )}
                </>
            )}
            {leftOut.length > 0 && <p>Left out: {leftOut.join(" and ")} with no date.</p>}
        </>
    );
}

function StalledDeals({ stalled }: { stalled: Stalled }) {
    const { count, value, withoutValue, longest } = stalled;
    const noValue = withoutValue === 0 ? ""
        : count === 1 ? " It has no value entered."
        : withoutValue === count ? " None of them has a value entered."
        : ` ${shown(withoutValue)} of them ${withoutValue === 1 ? "has" : "have"} no value entered.`;
    return (
        <>
            <p>
                Open deals that have been in the same stage for 14 days or more, with no message, call or meeting in the last 14 days and no meeting
                ahead. People you must not contact are left out. This is about today, not the week shown.
            </p>
            {count === 0 ? <p className="text-foreground">No deals are stalled.</p> : (
                <>
                    <p className="text-foreground">
                        {counted(count, "deal is", "deals are")} stalled{value > 0 && `, with a deal value of ${shown(value)}${count === 1 ? "" : " together"}`}.{noValue}
                    </p>
                    <div>
                        {count > longest.length && <p className="mb-1 text-xs">The five that wait longest</p>}
                        <ol className="divide-y divide-border">
                            {longest.map((deal) => (
                                <li key={deal.id} className="flex items-start justify-between gap-4 py-2.5">
                                    <div className="min-w-0">
                                        <Link href={`/leads/${deal.id}`} className="font-medium text-primary break-words hover:underline">{deal.name}</Link>
                                        <p className="text-xs">{counted(deal.days, "day", "days")} in its stage</p>
                                    </div>
                                    <p className={deal.value === null ? "shrink-0 text-xs leading-5" : "shrink-0 tabular-nums text-foreground"}>
                                        {deal.value === null ? "No value entered" : shown(deal.value)}
                                    </p>
                                </li>
                            ))}
                        </ol>
                    </div>
                    <p>Deal value is what your team typed in. It has no currency and is not money received.</p>
                </>
            )}
        </>
    );
}

function Part({ title, children }: { title: string; children: ReactNode }) {
    return (
        <div className="space-y-4">
            <h3 className="text-sm font-medium text-foreground">{title}</h3>
            {children}
        </div>
    );
}

function Fact({ label, value, note }: { label: string; value: string | null; note?: string }) {
    return (
        <div>
            <dt>{label}</dt>
            <dd className={value === null ? "mt-1 text-sm leading-8" : "mt-1 text-2xl font-medium tabular-nums text-foreground"}>{value ?? "Not enough data"}</dd>
            {note && <dd className="text-xs">{note}</dd>}
        </div>
    );
}

function Empty({ children }: { children: ReactNode }) {
    return (
        <p className="rounded-lg border border-dashed border-border px-4 py-5">
            {children} <Link href="/pipeline" className="text-primary hover:underline">Open pipeline</Link>
        </p>
    );
}
