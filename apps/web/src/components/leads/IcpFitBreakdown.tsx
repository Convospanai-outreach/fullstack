import { GlassCard } from "@/components/ui/GlassCard";
import { Badge } from "@/components/ui/badge";
import { DECISION_PROCESS_LABELS, FIT_DIMENSIONS, type FitStatus } from "@/lib/icpScoring";
import type { LeadFitView } from "@/lib/icpScoring";

const STATUS: Record<FitStatus, { label: string; className: string }> = {
    match: { label: "Matches", className: "text-success" },
    miss: { label: "Doesn't match", className: "text-destructive" },
    unknown: { label: "Unknown", className: "text-muted-foreground" },
};

const ROLE_LABEL = { budget_owner: "Holds the budget", buyer: "Buyer", other: "Not the buyer or budget owner" } as const;

const usd = (n: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(n);

/** "Fit 60% · 3 of 5 checked", or that nothing could be checked. */
export function fitSummary(view: Pick<LeadFitView, "fit" | "known" | "specified">): string {
    if (view.fit === null) return view.specified ? `Fit unknown · 0 of ${view.specified} checked` : "No fit criteria";
    return `Fit ${view.fit}% · ${view.known} of ${view.specified} checked`;
}

/** Who the company is and why it would buy, part by part, against the campaign's ICP. */
export function IcpFitBreakdown({ view }: { view: LeadFitView }) {
    return (
        <GlassCard className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-lg font-semibold">ICP fit{view.icpName ? `: ${view.icpName}` : ""}</h3>
                <div className="flex flex-wrap gap-2">
                    <Badge variant="outline">{fitSummary(view)}</Badge>
                    {view.priority !== null ? <Badge variant="outline" title="Fit raised by intent">Priority {view.priority}</Badge> : null}
                </div>
            </div>
            {view.parts.length ? (
                <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1 text-sm">
                    {view.parts.map((p) => (
                        <li key={p.dimension} className="flex justify-between gap-4">
                            <span>{FIT_DIMENSIONS[p.dimension].label}</span>
                            <span className={STATUS[p.status].className}>{STATUS[p.status].label}</span>
                        </li>
                    ))}
                </ul>
            ) : (
                <p className="text-sm text-muted-foreground">The campaign's ICP has no criteria to check yet. Add them in the ICP Builder.</p>
            )}
            <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
                {view.dealRole ? (
                    <div><dt className="text-muted-foreground">In the deal</dt><dd>{ROLE_LABEL[view.dealRole]}</dd></div>
                ) : null}
                {view.decisionProcess ? (
                    <div><dt className="text-muted-foreground">How they decide</dt><dd>{DECISION_PROCESS_LABELS[view.decisionProcess]}</dd></div>
                ) : null}
                {view.valuePotential !== null ? (
                    <div><dt className="text-muted-foreground">Value potential</dt><dd title="The ICP's typical deal, weighted by fit">{usd(view.valuePotential)}</dd></div>
                ) : null}
            </dl>
            {view.challenge ? <p className="text-xs text-muted-foreground">Problem you solve: {view.challenge}</p> : null}
            <p className="text-xs text-muted-foreground">
                {view.websiteSignalsCheckedAt
                    ? `Website signs from NetJana, checked ${new Date(view.websiteSignalsCheckedAt).toLocaleDateString()}.`
                    : "Website signs not checked yet. Use Check websites on the campaign when NetJana is connected."}
            </p>
        </GlassCard>
    );
}
