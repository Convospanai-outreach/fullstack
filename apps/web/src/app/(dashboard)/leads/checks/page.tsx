"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import useSWR, { useSWRConfig } from "swr";
import { toast } from "sonner";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { confirmAction } from "@/components/ui/confirmAction";
import { GlassCard } from "@/components/ui/GlassCard";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { getBrowserApiUrl } from "@/lib/api/browserBase";
import { fetcher } from "@/lib/fetcher";
import { GroupRow, leadCount, LISTED, listUrl, META, type Decide, type Group } from "./GroupRow";

// What the lead check says about the team's leads (apps/api modules/lead-check), and where a person decides
// the ones the rules did not pass. Whether a lead that is not Pass is held is the switch in Settings > Governance.

type Report = {
    gateOn: boolean;
    audiences: { id: string; name: string }[];
    verdicts: { verdict: string; count: number }[];
    groups: Group[];
    decided: { icpId: string; audience: string; label: string; decision: "PASS" | "REJECT"; by: string | null; count: number; remembered: boolean }[];
    notReady: { icpId: string; audience: string }[];
    sample: { id: string; jobTitle: string | null; company: string | null; location: string | null; verdict: string; label: string }[];
};

const VERDICTS: Record<string, { label: string; variant: NonNullable<BadgeProps["variant"]> }> = {
    PASS: { label: "Pass", variant: "success" },
    REVIEW: { label: "Review", variant: "warning" },
    REJECT: { label: "Reject", variant: "danger" },
    WAITING: { label: "Waiting for Jev", variant: "info" },
    NOT_READY: { label: "Audience not ready", variant: "secondary" },
    NOT_CHECKED: { label: "Not checked yet", variant: "outline" },
};

function Verdict({ verdict }: { verdict: string }) {
    const { label, variant } = VERDICTS[verdict] ?? { label: verdict, variant: "outline" as const };
    // The badge's own text colour is too pale to read at this size (Review: 2.7 to 1 in light mode, 4.5 is needed).
    return <Badge variant={variant} className="text-foreground">{label}</Badge>;
}

const TH = "px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-foreground";
const TD = "px-4 py-3 text-sm text-foreground";
const LINK = "font-medium text-primary hover:underline";
const FIRST = 10;

/** The first ten rows: deciding one brings up the next, so a long list does not push the rest of the page away. */
function Rows({ what, children }: { what: string; children: ReactNode[] }) {
    const [all, setAll] = useState(false);
    return (
        <>
            <ul className="divide-y divide-border">{all ? children : children.slice(0, FIRST)}</ul>
            {!all && children.length > FIRST ? <div className="p-2"><Button variant="ghost" size="sm" onClick={() => setAll(true)}>Show all {children.length} {what}</Button></div> : null}
        </>
    );
}

export default function LeadChecksPage() {
    const [icpId, setIcpId] = useState("");
    const [limit, setLimit] = useState(LISTED);
    const [saving, setSaving] = useState(false);
    const { mutate: refresh } = useSWRConfig();
    const { data, error, isLoading, mutate } = useSWR<Report>(listUrl("/lead-checks", icpId ? { icpId } : {}, limit), fetcher, { keepPreviousData: true });

    const decide: Decide = async (group, decision, lead) => {
        // With the switch on, a yes lets messages out, and those cannot be called back.
        if (data?.gateOn && decision === "PASS") {
            const question = lead
                ? `Is ${lead.fullName ?? "this lead"} the right person for ${group.audience}? A first message that waits for this answer will go out.`
                : `Are these the right people for ${group.audience}? ${leadCount(group.count)}: ${group.label}. First messages that wait for this answer will go out.`;
            if (!(await confirmAction(question, lead ? "Right person" : "Right people"))) return;
        }
        // Undo goes by reason, so it takes back both answers when some leads got a yes and others a no.
        const answers = decision ? [] : (data?.decided ?? []).filter((d) => d.icpId === group.icpId && d.label === group.label);
        if (answers.length > 1 && !(await confirmAction(`Some leads with this reason are marked as the right people and others as the wrong people. Undo takes back both: ${leadCount(answers.reduce((sum, d) => sum + d.count, 0))}.`, "Undo"))) return;
        setSaving(true);
        try {
            const res = await fetch(getBrowserApiUrl("/lead-checks/decide"), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ icpId: group.icpId, label: group.label, verdict: group.verdict, decision, ...(lead ? { leadIds: [lead.leadId] } : {}) }),
            }).catch(() => null);
            const answer = await res?.json().catch(() => null);
            if (!res?.ok) {
                toast.error(`Not saved. ${answer?.error ?? "Try again."}`);
                return;
            }
            const done = !answer ? "Saved." : decision
                ? `${leadCount(answer.changed)} marked as the ${decision === "PASS" ? "right" : "wrong"} ${answer.changed === 1 ? "person" : "people"}.`
                : `Undone for ${leadCount(answer.changed)}. The rules decide again.`;
            toast.success(answer?.remembered ? `${done} Later leads with the same reason get the same answer.` : done);
            // The report and the leads of every open group.
            await refresh((key) => typeof key === "string" && key.startsWith(getBrowserApiUrl("/lead-checks")));
        } finally {
            setSaving(false);
        }
    };

    const showAudience = (data?.audiences.length ?? 0) > 1;
    const rows = (verdict: Group["verdict"]) => (data?.groups ?? []).filter((g) => g.verdict === verdict)
        .map((g) => <GroupRow key={`${g.icpId} ${g.label}`} group={g} showAudience={showAudience} saving={saving} decide={decide} />);
    const review = rows("REVIEW");
    const reject = rows("REJECT");

    return (
        <div className="space-y-6" aria-busy={isLoading}>
            <SectionHeader title="Lead check" subtitle="Is each lead the right person for the audience of its campaign?" />

            {error ? (
                <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-destructive">
                    The lead check did not load.
                    <Button variant="outline" size="sm" onClick={() => mutate()}>Try again</Button>
                </div>
            ) : !data ? (
                <p role="status" className="text-sm text-muted-foreground">Loading…</p>
            ) : (
                <>
                    <p className="rounded-lg border border-info/30 bg-info/10 px-4 py-3 text-sm font-medium text-foreground">
                        {data.gateOn ? "On. A lead that is not Pass gets no first message until someone says yes." : "Test run. Nothing is blocked."}{" "}
                        <Link href="/settings/governance" className={LINK}>{data.gateOn ? "Change this" : "Switch it on"} in Settings &gt; Governance</Link>
                    </p>

                    {data.notReady.length ? (
                        <ul className="space-y-1 break-words rounded-lg border border-warning/30 bg-warning/10 px-4 py-3 text-sm text-foreground">
                            {data.notReady.map((a) => (
                                <li key={a.icpId}>{a.audience} names no job title, so its leads cannot be checked. <Link href="/icp-builder" className={LINK}>Open the ICP Builder</Link></li>
                            ))}
                        </ul>
                    ) : null}

                    {showAudience ? (
                        <div>
                            <label htmlFor="audience" className="mb-1 block text-xs font-semibold uppercase tracking-wider text-muted-foreground">Audience</label>
                            <select
                                id="audience"
                                value={icpId}
                                onChange={(e) => setIcpId(e.target.value)}
                                className="max-w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground shadow-sm focus:outline-none focus:ring-2 focus:ring-primary"
                            >
                                <option value="">All audiences</option>
                                {data.audiences.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                            </select>
                        </div>
                    ) : null}

                    {data.verdicts.length === 0 ? (
                        <GlassCard>
                            <p className="text-sm text-muted-foreground">No leads to check yet. Leads are checked once they are in a campaign that has an audience.</p>
                        </GlassCard>
                    ) : (
                        <>
                            <div className="flex flex-wrap gap-4">
                                {data.verdicts.map((v) => (
                                    <GlassCard key={v.verdict} className="min-w-36 space-y-2 p-4">
                                        <Verdict verdict={v.verdict} />
                                        <p className="text-2xl font-semibold text-foreground">{v.count.toLocaleString()}</p>
                                    </GlassCard>
                                ))}
                            </div>

                            <section className="glass" aria-labelledby="to-decide">
                                <h2 id="to-decide" className="px-4 pt-4 text-lg font-semibold">To decide</h2>
                                <p className="px-4 pb-4 text-sm text-muted-foreground">{data.groups.length ? "One answer covers every lead with the same reason." : "Nothing to decide right now."}{data.groups.length >= limit ? ` These are the first ${limit} groups.` : null}</p>
                                {review.length ? (
                                    <div className="border-t border-border">
                                        <h3 className="px-4 pt-4 text-sm font-semibold">Review: the rules could not tell</h3>
                                        <Rows what="groups">{review}</Rows>
                                    </div>
                                ) : null}
                                {reject.length ? (
                                    <div className="border-t border-border">
                                        <h3 className="px-4 pt-4 text-sm font-semibold">Reject: the rules say these are the wrong people</h3>
                                        <p className="px-4 text-sm text-muted-foreground">If you agree, leave them. Say &quot;Right people&quot; only to overrule the rules.</p>
                                        <Rows what="groups">{reject}</Rows>
                                    </div>
                                ) : null}
                                {data.groups.length >= limit ? <div className="border-t border-border p-2"><Button variant="ghost" size="sm" onClick={() => setLimit(limit + LISTED)}>Show more groups</Button></div> : null}
                            </section>

                            {data.decided.length ? (
                                <section className="glass" aria-labelledby="decided">
                                    <h2 id="decided" className="px-4 pt-4 text-lg font-semibold">Decided</h2>
                                    <p className="px-4 text-sm text-muted-foreground">Remembered: later leads with the same reason get the same answer.</p>
                                    <Rows what="decisions">
                                        {data.decided.map((d) => (
                                            <li key={`${d.icpId} ${d.label} ${d.decision}`} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                                                <div className="min-w-0 flex-1 basis-60 space-y-1">
                                                    <p className="break-words text-sm font-medium text-foreground">{d.label}</p>
                                                    <p className={META}>{[showAudience ? d.audience : null, leadCount(d.count), d.by ? `by ${d.by}` : null].filter(Boolean).join(" · ")}</p>
                                                    <div className="flex flex-wrap gap-2">
                                                        <Badge variant={d.decision === "PASS" ? "success" : "danger"} className="text-foreground">{d.decision === "PASS" ? "Right people" : "Wrong people"}</Badge>
                                                        {d.remembered ? <Badge variant="outline">Remembered</Badge> : null}
                                                    </div>
                                                </div>
                                                <Button variant="outline" size="sm" disabled={saving} aria-label={`Undo: ${d.label}${showAudience ? `, ${d.audience}` : ""}`} onClick={() => decide(d, null)}>Undo</Button>
                                            </li>
                                        ))}
                                    </Rows>
                                </section>
                            ) : null}

                            {data.sample.length ? <section className="glass overflow-x-auto" aria-labelledby="sample">
                                <h2 id="sample" className="px-4 pt-4 text-lg font-semibold">Leads picked at random</h2>
                                <p className="px-4 pb-2 text-sm text-muted-foreground">Read these and see whether you agree. The same leads show each time.</p>
                                <table className="min-w-full divide-y divide-border">
                                    <thead><tr><th scope="col" className={TH}>Job title</th><th scope="col" className={TH}>Company</th><th scope="col" className={TH}>Location</th><th scope="col" className={TH}>Verdict</th><th scope="col" className={TH}>Reason</th></tr></thead>
                                    <tbody className="divide-y divide-border">
                                        {data.sample.map((s) => (
                                            <tr key={s.id}>
                                                <td className={TD}>{s.jobTitle ?? "Unknown"}</td>
                                                <td className={TD}>{s.company ?? "Unknown"}</td>
                                                <td className={TD}>{s.location ?? "Unknown"}</td>
                                                <td className={TD}><Verdict verdict={s.verdict} /></td>
                                                <td className={TD}>{s.label}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </section> : null}
                        </>
                    )}
                </>
            )}
        </div>
    );
}
