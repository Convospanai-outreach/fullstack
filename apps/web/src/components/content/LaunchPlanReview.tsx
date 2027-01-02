"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import useSWR from "swr";
import { toast } from "sonner";
import { getBrowserApiUrl } from "@/lib/api/browserBase";
import { STAGE_META, STAGES, STATUS_LABEL, type FunnelStage } from "@/lib/contentCalendar";
import { PLAN_STATUS, type PlanSummary } from "./LaunchPlans";
import { confirmAction } from "@/components/ui/confirmAction";

// One launch plan: everything the wizard drafted, in one place, and one button to delete it all.

type PlanPost = {
    id: string;
    body: string;
    channelCaptions: { INSTAGRAM?: string; LINKEDIN?: string } | null;
    visualBrief: string | null;
    funnelStage: FunnelStage;
    status: keyof typeof STATUS_LABEL;
    scheduledAt: string | null;
    targets: { status: string; socialAccount: { id: string; platform: string; handle: string | null } }[];
};
type PlanPage = { id: string; campaignId: string; slug: string; title: string | null; status: string };
type PlanSequence = {
    id: string;
    campaignId: string | null;
    name: string;
    status: string;
    funnelStage: FunnelStage | null;
    steps: { delayDays: number; subject: string | null }[];
    _count: { enrollments: number };
};
export type PlanDetail = Omit<PlanSummary, "_count"> & {
    notes: string | null;
    leadMagnetPage: PlanPage | null;
    salesPage: PlanPage | null;
    keywordTrigger: { id: string; keywords: string[]; active: boolean; socialAccount: { platform: string; handle: string | null } } | null;
    sequences: PlanSequence[];
    nurtureActivatedAt: string | null;
    mailboxes: { id: string; email: string }[];
    productAutomation: { automationsActive: boolean; cartAbandonSequenceId: string | null; postPurchaseSequenceId: string | null } | null;
    bookingUrl: string | null;
    icpCreated: boolean;
    product: { id: string; name: string } | null;
    icp: { id: string; name: string } | null;
    contentPosts: PlanPost[];
};

class NotFound extends Error {}
const fetcher = async (url: string) => {
    const res = await fetch(url, { cache: "no-store" });
    if (res.status === 404) throw new NotFound();
    if (!res.ok) throw new Error(`plan ${res.status}`);
    return (await res.json()).run;
};

const when = (iso: string | null) =>
    iso ? new Date(iso).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "No time set";

export function LaunchPlanReview({ id }: { id: string }) {
    const router = useRouter();
    const url = getBrowserApiUrl(`/content/playbooks/${encodeURIComponent(id)}`);
    const { data, error, mutate } = useSWR<PlanDetail>(url, fetcher, {
        // Poll while the posts are being written.
        refreshInterval: (latest) => (latest?.status === "GENERATING" && !latest.stale ? 4000 : 0),
    });
    const [busy, setBusy] = useState<string | null>(null);
    const [mailboxId, setMailboxId] = useState("");

    if (error instanceof NotFound) return <p className="text-sm text-muted-foreground">This plan doesn&apos;t exist, or the creator funnel isn&apos;t on for this workspace.</p>;
    if (error) return <p className="text-sm text-destructive">Couldn&apos;t load the plan.</p>;
    if (!data) return <p className="text-sm text-muted-foreground">Loading plan...</p>;

    const retry = async () => {
        setBusy("retry");
        try {
            const res = await fetch(`${url}/retry`, { method: "POST" });
            const body = await res.json().catch(() => null);
            if (!res.ok) toast.error(typeof body?.error === "string" ? body.error : "Couldn't start again.");
            await mutate();
        } finally {
            setBusy(null);
        }
    };

    const remove = async () => {
        if (!(await confirmAction("Delete this plan and all of its drafts (posts, pages, auto-reply, email sequences)? Anything already live stays.", "Delete plan"))) return;
        setBusy("delete");
        try {
            const res = await fetch(url, { method: "DELETE" });
            const body = await res.json().catch(() => null);
            if (!res.ok) {
                toast.error(typeof body?.error === "string" ? body.error : "Couldn't delete the plan.");
                return;
            }
            const kept = [
                body.kept ? `${body.kept} live post${body.kept === 1 ? "" : "s"}` : null,
                body.pagesKept ? `${body.pagesKept} published page${body.pagesKept === 1 ? "" : "s"}` : null,
                body.triggerKept ? "the switched-on auto-reply" : null,
                body.sequencesKept ? `${body.sequencesKept} email sequence${body.sequencesKept === 1 ? "" : "s"} in use` : null,
            ].filter(Boolean);
            const also = [
                body.pagesDeleted ? `${body.pagesDeleted} draft page${body.pagesDeleted === 1 ? "" : "s"}` : null,
                body.sequencesDeleted ? `${body.sequencesDeleted} email sequence${body.sequencesDeleted === 1 ? "" : "s"}` : null,
            ].filter(Boolean);
            toast.success(`Deleted ${body.deleted} drafts${also.length ? ` and ${also.join(" and ")}` : ""}.${kept.length ? ` Kept ${kept.join(", ")}.` : ""}`);
            router.push("/content/plans");
        } finally {
            setBusy(null);
        }
    };

    const post = async (path: string, body: unknown, done: (result: any) => string) => {
        setBusy(path);
        try {
            const res = await fetch(`${url}/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
            const result = await res.json().catch(() => null);
            if (!res.ok) toast.error(typeof result?.error === "string" ? result.error : "Couldn't save. Try again.");
            else toast.success(done(result));
            await mutate();
        } finally {
            setBusy(null);
        }
    };
    const nurtureOn = Boolean(data.nurtureActivatedAt);
    const nurtureSeq = data.sequences.find((s) => s.funnelStage === "MOFU");
    const productSeqs = data.sequences.filter((s) => s.funnelStage === "BOFU" || s.funnelStage === "POST");
    const productUses = (id: string) => data.productAutomation?.cartAbandonSequenceId === id || data.productAutomation?.postPurchaseSequenceId === id;
    const mailboxPicker = (
        <select aria-label="Send the emails from" value={mailboxId} onChange={(e) => setMailboxId(e.target.value)} className="h-9 rounded-md border border-border bg-background px-2 text-sm text-foreground">
            <option value="">Send from...</option>
            {data.mailboxes.map((m) => <option key={m.id} value={m.id}>{m.email}</option>)}
        </select>
    );

    const counts = STAGES.map((s) => [s, data.contentPosts.filter((p) => p.funnelStage === s).length] as const).filter(([, n]) => n > 0);
    const canRetry = data.status === "FAILED" || data.stale;

    return (
        <div className="space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-border p-4">
                <div className="space-y-1 text-sm">
                    <div className="font-semibold text-foreground">{data.name}</div>
                    <div className="text-muted-foreground">
                        {data.stale ? "Stopped before it finished." : PLAN_STATUS[data.status]}
                        {data.product && <> · Offer: {data.product.name}</>}
                        {data.bookingUrl && <> · Offer: a call (<a href={data.bookingUrl} target="_blank" rel="noreferrer" className="text-primary hover:underline">booking link</a>)</>}
                        {data.icp && <> · Audience: {data.icp.name}</>}
                    </div>
                    {counts.length > 0 && (
                        <div className="flex flex-wrap gap-2 pt-1">
                            {counts.map(([s, n]) => (
                                <span key={s} className={`rounded border px-1.5 text-xs ${STAGE_META[s].className}`}>{STAGE_META[s].label}: {n}</span>
                            ))}
                        </div>
                    )}
                </div>
                <div className="flex gap-2">
                    {canRetry && (
                        <button type="button" data-write onClick={retry} disabled={busy !== null} className="h-9 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground disabled:opacity-50">
                            {busy === "retry" ? "Starting..." : "Try again"}
                        </button>
                    )}
                    <button type="button" data-write onClick={remove} disabled={busy !== null} className="h-9 rounded-md border border-destructive/30 px-3 text-sm text-destructive disabled:opacity-50">
                        {busy === "delete" ? "Deleting..." : "Delete plan and drafts"}
                    </button>
                </div>
            </div>

            {data.status === "GENERATING" && !data.stale && <p className="text-sm text-muted-foreground">Writing your posts. This takes a minute or two; the page updates by itself.</p>}
            {data.status === "FAILED" && <p className="text-sm text-destructive">{data.error || "Something went wrong."}</p>}
            {data.notes && <p className="rounded-md border border-warning/30 bg-warning/10 p-3 text-sm text-foreground">{data.notes}</p>}

            {(data.leadMagnetPage || data.salesPage || data.keywordTrigger) && (
                <section className="grid gap-3 md:grid-cols-3">
                    {([["Lead-magnet page", data.leadMagnetPage], ["Sales page", data.salesPage]] as const).map(([label, page]) =>
                        page ? (
                            <div key={label} className="space-y-1 rounded-lg border border-border p-4 text-sm">
                                <div className="text-xs font-medium text-muted-foreground">{label}</div>
                                <div className="text-foreground">{page.title || `/p/${page.slug}`}</div>
                                <div className="text-xs text-muted-foreground">{page.status === "published" ? "Published" : "Draft: edit and publish it in the landing page editor"}</div>
                                <Link href={`/landing-agent/${encodeURIComponent(page.campaignId)}/editor`} className="text-xs text-primary hover:underline">Open in editor</Link>
                            </div>
                        ) : null,
                    )}
                    {data.keywordTrigger && (
                        <div className="space-y-1 rounded-lg border border-border p-4 text-sm">
                            <div className="text-xs font-medium text-muted-foreground">Comment keyword auto-reply</div>
                            <div className="text-foreground">
                                &quot;{data.keywordTrigger.keywords.join(", ")}&quot; on {data.keywordTrigger.socialAccount.handle || data.keywordTrigger.socialAccount.platform}
                            </div>
                            <div className="text-xs text-muted-foreground">
                                {data.keywordTrigger.active ? "On" : "Off: publish the lead-magnet page, then switch it on"}
                            </div>
                            <Link href="/settings/social" className="text-xs text-primary hover:underline">Settings &gt; Social accounts</Link>
                        </div>
                    )}
                </section>
            )}

            {data.sequences.length > 0 && (
                <section className="space-y-3">
                    <p className="text-sm text-muted-foreground">
                        Email sequences, saved as draft campaigns. Nobody is added to them and nothing is sent until you switch them on.
                    </p>
                    {data.status === "READY" && (nurtureSeq || (data.product && productSeqs.length > 0)) && (
                        <div className="space-y-2 rounded-lg border border-border p-4 text-sm">
                            {data.mailboxes.length === 0 ? (
                                <p className="text-muted-foreground">
                                    Connect a mailbox in <Link href="/settings/mailboxes" className="text-primary hover:underline">Settings</Link> to send these emails.
                                </p>
                            ) : (
                                <>
                                    {nurtureSeq && (
                                        <div className="flex flex-wrap items-center gap-2">
                                            <span className="text-foreground">
                                                Nurture emails: <strong>{nurtureOn ? "On" : "Off"}</strong>
                                                <span className="text-muted-foreground">
                                                    {nurtureOn
                                                        ? " · new sign-ups on the lead-magnet page join them. Switching off stops new sign-ups joining; people already in carry on."
                                                        : " · switch on to add new sign-ups on the lead-magnet page."}
                                                </span>
                                            </span>
                                            {!nurtureOn && mailboxPicker}
                                            <button type="button" disabled={busy !== null || (!nurtureOn && !mailboxId)}
                                                data-write onClick={() => post("nurture", nurtureOn ? { active: false } : { active: true, mailboxId }, (r) => (r?.active ? "Nurture emails switched on." : "Nurture emails switched off."))}
                                                className="h-9 rounded-md border border-border px-3 text-sm text-foreground disabled:opacity-50">
                                                {nurtureOn ? "Switch off" : "Switch on"}
                                            </button>
                                        </div>
                                    )}
                                    {data.product && productSeqs.length > 0 && (
                                        productSeqs.every((s) => productUses(s.id)) ? (
                                            <p className="text-muted-foreground">
                                                {data.product.name} uses the checkout reminder and after-purchase sequences. They send while its automations are on
                                                (<Link href="/settings/payments" className="text-primary hover:underline">Settings &gt; Payments</Link>).
                                            </p>
                                        ) : data.productAutomation?.automationsActive ? (
                                            <p className="text-muted-foreground">
                                                To use these on {data.product.name}, switch its automations off in{" "}
                                                <Link href="/settings/payments" className="text-primary hover:underline">Settings &gt; Payments</Link> first.
                                            </p>
                                        ) : (
                                            <div className="flex flex-wrap items-center gap-2">
                                                <span className="text-foreground">Use the checkout reminder and after-purchase sequences on {data.product.name}</span>
                                                {!nurtureSeq || nurtureOn ? mailboxPicker : null}
                                                <button type="button" disabled={busy !== null || !mailboxId}
                                                    data-write onClick={() => post("product", { mailboxId }, (r) =>
                                                        r?.cartAbandon || r?.postPurchase
                                                            ? "Added to the product. They send once you switch its automations on in Settings > Payments."
                                                            : "The product already uses other sequences; nothing changed.")}
                                                    className="h-9 rounded-md border border-border px-3 text-sm text-foreground disabled:opacity-50">
                                                    Use on product
                                                </button>
                                            </div>
                                        )
                                    )}
                                </>
                            )}
                        </div>
                    )}
                    <div className="grid gap-3 md:grid-cols-3">
                        {data.sequences.map((seq) => (
                            <div key={seq.id} className="space-y-2 rounded-lg border border-border p-4 text-sm">
                                <div className="flex items-center gap-2">
                                    {seq.funnelStage && <span className={`rounded border px-1.5 text-xs ${STAGE_META[seq.funnelStage].className}`}>{STAGE_META[seq.funnelStage].label}</span>}
                                    <span className="text-foreground">{seq.name}</span>
                                </div>
                                <ol className="space-y-1 text-xs text-muted-foreground">
                                    {seq.steps.map((step, i) => (
                                        <li key={i}>{step.delayDays === 0 ? "Right away" : `${step.delayDays} day${step.delayDays === 1 ? "" : "s"} later`}: {step.subject || "(no subject)"}</li>
                                    ))}
                                </ol>
                                <div className="text-xs text-muted-foreground">
                                    {seq._count.enrollments > 0 ? `${seq._count.enrollments} joined` : "Draft: nobody added yet"}
                                </div>
                                {seq.campaignId && (
                                    <Link href={`/campaigns/${encodeURIComponent(seq.campaignId)}`} className="text-xs text-primary hover:underline">Edit in campaigns</Link>
                                )}
                            </div>
                        ))}
                    </div>
                </section>
            )}

            {data.contentPosts.length > 0 && (
                <>
                    <p className="text-sm text-muted-foreground">
                        These are drafts. Edit any of them in the <Link href="/content/calendar" className="text-primary hover:underline">content calendar</Link>, add
                        an image, and send it for approval. Nothing is posted until it&apos;s approved.
                    </p>
                    <ul className="space-y-3">
                        {data.contentPosts.map((post) => (
                            <li key={post.id} className="space-y-3 rounded-lg border border-border p-4">
                                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                                    <span className={`rounded border px-1.5 ${STAGE_META[post.funnelStage].className}`}>{STAGE_META[post.funnelStage].label}</span>
                                    <span>{when(post.scheduledAt)}</span>
                                    <span>· {STATUS_LABEL[post.status]}</span>
                                    {post.targets.map((t) => <span key={t.socialAccount.id}>· {t.socialAccount.handle || t.socialAccount.platform}</span>)}
                                </div>
                                <div className="grid gap-3 md:grid-cols-3">
                                    {[
                                        ["Facebook", post.body],
                                        ["Instagram", post.channelCaptions?.INSTAGRAM || post.body],
                                        ["LinkedIn", post.channelCaptions?.LINKEDIN || post.body],
                                    ].map(([label, text]) => (
                                        <div key={label} className="space-y-1">
                                            <div className="text-xs font-medium text-muted-foreground">{label}</div>
                                            <p className="whitespace-pre-wrap text-sm text-foreground">{text}</p>
                                        </div>
                                    ))}
                                </div>
                                {post.visualBrief && <p className="text-xs text-muted-foreground">Suggested visual: {post.visualBrief}</p>}
                            </li>
                        ))}
                    </ul>
                </>
            )}
            {data.icpCreated && data.icp && <p className="text-xs text-muted-foreground">The audience &quot;{data.icp.name}&quot; was saved in the ICP builder and stays if you delete this plan.</p>}
        </div>
    );
}
