"use client";

import { useEffect, useRef, useState } from "react";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { GlassCard } from "@/components/ui/GlassCard";
import { toast } from "sonner";
import { Check, AlertCircle, Clock, Info } from "lucide-react";
import { CAPSULE_ACTIONS, ContextCapsule } from "@/components/approvals/ContextCapsule";
import { getExpiryState, formatTimeLeft } from "@/lib/approvalExpiry";
import { StalledNudgeList } from "@/components/overseer/StalledNudgeList";
import { ApprovalRecord } from "@/components/approvals/ApprovalRecord";
import { confirmAction } from "@/components/ui/confirmAction";
import { isFlaggedHold } from "@/lib/approvalHold";

interface NeedsAttentionItem {
    id: string;
    channel: string | null;
    leadName: string | null;
    leadEmail: string | null;
    reason: string;
    createdAt: string;
    canRetry: boolean;
    canResend: boolean;
}

interface ApprovalRequest {
    id: string;
    actionType: string;
    entityType: string;
    entityId: string;
    status: string;
    tier: string;
    reason: string;
    payload?: {
        subject?: string;
        body?: string;
        recipient?: string;
        mediaUrls?: string[]; // CONTENT_POST_PUBLISH: the post's images
        emailId?: string;
        leadId?: string;
        campaignId?: string;
    };
    requester: {
        name: string;
        email: string;
        image: string;
    };
    createdAt: string;
    autoDenyAt?: string | null;
}

function BreakerPill({ state }: { state: string | null }) {
    if (!state || state === "CLOSED") {
        return (
            <span className="px-3 py-1 rounded-full bg-success/10 text-success text-xs border border-success/20 font-medium uppercase tracking-wide">
                Queue Healthy
            </span>
        );
    }
    const label = state === "HALF_OPEN" ? "Recovering" : "Backed Up";
    return (
        <span className="px-3 py-1 rounded-full bg-destructive/10 text-destructive text-xs border border-destructive/20 font-medium uppercase tracking-wide" title="Queued-approval timeouts extended to 72h and new stall nudges paused until this recovers.">
            {label}
        </span>
    );
}

function TierBadge({ tier }: { tier: string }) {
    if (tier === "HARD_BLOCK") {
        return (
            <span className="px-2 py-0.5 rounded-full bg-destructive/10 text-destructive text-xs border border-destructive/20 font-medium uppercase tracking-wide">
                Hard Block
            </span>
        );
    }
    return (
        <span className="px-2 py-0.5 rounded-full bg-warning/10 text-warning text-xs border border-warning/20 font-medium uppercase tracking-wide">
            Queued
        </span>
    );
}

// Shows the real auto-deny deadline for a QUEUED request instead of a hardcoded
// "24h": nothing for requests with no expiry (AUTO/HARD_BLOCK, or legacy rows
// with a null autoDenyAt), a muted countdown otherwise, and a red "Expiring
// soon" once inside the warning window - the same point the reviewer gets a
// warning notification. Classification logic lives in @/lib/approvalExpiry.
function ExpiryBadge({ autoDenyAt }: { autoDenyAt?: string | null }) {
    const state = getExpiryState(autoDenyAt);
    if (state === "none" || !autoDenyAt) return null;

    if (state === "expired") {
        return (
            <span className="px-2 py-0.5 rounded-full bg-destructive/10 text-destructive text-xs border border-destructive/20 font-medium uppercase tracking-wide flex items-center gap-1">
                <Clock className="w-3 h-3" /> Expired
            </span>
        );
    }
    if (state === "soon") {
        return (
            <span className="px-2 py-0.5 rounded-full bg-destructive/10 text-destructive text-xs border border-destructive/20 font-medium uppercase tracking-wide flex items-center gap-1">
                <Clock className="w-3 h-3" /> Expiring soon · {formatTimeLeft(autoDenyAt)}
            </span>
        );
    }
    return (
        <span className="px-2 py-0.5 rounded-full bg-muted text-muted-foreground text-xs border border-border font-medium uppercase tracking-wide flex items-center gap-1">
            <Clock className="w-3 h-3" /> Auto-denies in {formatTimeLeft(autoDenyAt)}
        </span>
    );
}

export default function ApprovalsPage() {
    const [requests, setRequests] = useState<ApprovalRequest[]>([]);
    const [needsAttention, setNeedsAttention] = useState<NeedsAttentionItem[]>([]);
    const [breakerState, setBreakerState] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);
    const [processing, setProcessing] = useState<string | null>(null);

    useEffect(() => {
        fetchRequests();
        fetchBreakerState();
        // New approvals appear without a reload; skip while the tab is hidden.
        const timer = setInterval(() => {
            if (document.visibilityState === "visible") fetchRequests(true);
        }, 30_000);
        return () => clearInterval(timer);
    }, []);

    const fetchBreakerState = async () => {
        try {
            const res = await fetch("/api/overseer/breaker");
            const data = await res.json();
            if (data.state) {
                setBreakerState(data.state);
            }
        } catch (err) {
            console.error("Failed to load breaker state", err);
        }
    };

    const fetchRequests = async (quiet = false) => {
        try {
            // Assuming context provides teamId or API infers it from session
            // For MVP we just hit the endpoint, assuming it might default or we need to pass a teamId query param
            // Ideally we get teamId from a context provider
            const res = await fetch("/api/approvals");
            const data = await res.json();
            if (data.requests) {
                setRequests(data.requests);
            }
            setNeedsAttention(data.needsAttention ?? []);
        } catch (err) {
            console.error("Failed to load approvals", err);
            if (!quiet) toast.error("Failed to load requests");
        } finally {
            setLoading(false);
        }
    };

    const [edits, setEdits] = useState<Record<string, { subject?: string | undefined; body: string }>>({});

    // Retry / Write manually / Skip on a message that could not be written or sent.
    const [writing, setWriting] = useState<string | null>(null);
    const [drafts, setDrafts] = useState<Record<string, { subject: string; body: string }>>({});

    const handleAttention = async (item: NeedsAttentionItem, action: "RETRY" | "WRITE" | "SKIP" | "RESEND") => {
        setProcessing(item.id);
        try {
            const draft = action === "WRITE" ? drafts[item.id] : undefined;
            const res = await fetch(`/api/approvals/${item.id}`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ action, ...(draft ? { body: draft.body, ...(draft.subject.trim() ? { subject: draft.subject } : {}) } : {}) }),
            });
            if (!res.ok) {
                const data = await res.json().catch(() => ({}));
                throw new Error(data?.error || "Action failed");
            }
            toast.success(action === "RETRY" ? "Retrying: a new draft will be written" : action === "WRITE" ? "Your message is on its way" : action === "RESEND" ? "Sending again" : "Step skipped");
            setNeedsAttention(current => current.filter(n => n.id !== item.id));
            setWriting(null);
        } catch (err) {
            toast.error(err instanceof Error && err.message !== "Action failed" ? err.message : "Failed to process request");
        } finally {
            setProcessing(null);
        }
    };

    // Bulk decisions cover held messages only; a message with an open edit is decided on its own.
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [bulkBusy, setBulkBusy] = useState(false);
    const selectable = requests.filter(r => r.actionType === "MESSAGE_SEND" && r.payload?.body && !edits[r.id] && !isFlaggedHold(r.reason, r.payload));
    const picked = selectable.filter(r => selected.has(r.id));

    const toggleSelected = (id: string) =>
        setSelected(cur => {
            const next = new Set(cur);
            if (!next.delete(id)) next.add(id);
            return next;
        });

    const handleBulk = async (action: "APPROVE" | "REJECT") => {
        const ids = picked.map(r => r.id);
        if (ids.length === 0) return;
        if (action === "APPROVE" && !await confirmAction(`Approve and send ${ids.length} message${ids.length === 1 ? "" : "s"}? They will be sent as written.`, "Approve and send")) return;
        setBulkBusy(true);
        try {
            const res = await fetch("/api/approvals/bulk", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ action, ids, reason: action === "REJECT" ? "Rejected by admin" : undefined }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data?.error || "Action failed");
            const results: { id: string; ok: boolean; error?: string }[] = data.results ?? [];
            const done = new Set(results.filter(r => r.ok).map(r => r.id));
            const failed = results.filter(r => !r.ok);
            setRequests(current => current.filter(r => !done.has(r.id)));
            setSelected(new Set(failed.map(r => r.id)));
            const verb = action === "APPROVE" ? "approved" : "rejected";
            if (failed.length === 0) toast.success(`${done.size} message${done.size === 1 ? "" : "s"} ${verb}`);
            else toast.error(`${done.size} ${verb}, ${failed.length} could not be updated: ${failed[0].error}`);
        } catch (err) {
            toast.error(err instanceof Error && err.message !== "Action failed" ? err.message : "Failed to process request");
        } finally {
            setBulkBusy(false);
        }
    };

    const handleAction = async (id: string, action: "APPROVE" | "REJECT") => {
        setProcessing(id);
        try {
            const edit = action === "APPROVE" ? edits[id] : undefined;
            const res = await fetch(`/api/approvals/${id}`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ action, reason: action === "REJECT" ? "Rejected by admin" : undefined, ...edit })
            });

            if (!res.ok) {
                const data = await res.json().catch(() => ({}));
                throw new Error(data?.error || "Action failed");
            }

            toast.success(action === "APPROVE" ? "Request Approved" : "Request Rejected");

            // Remove from list or refresh
            setRequests(current => current.filter(r => r.id !== id));
        } catch (err) {
            toast.error(err instanceof Error && err.message !== "Action failed" ? err.message : "Failed to process request");
        } finally {
            setProcessing(null);
        }
    };

    // Keyboard: J/K move, A approve (asks first), R reject, E edit. Ignored while typing or with a dialog open.
    const [focusedId, setFocusedId] = useState<string | null>(null);
    const keyState = { requests, focusedId, processing, edits };
    const keyRef = useRef(keyState);
    const actRef = useRef(handleAction);
    useEffect(() => {
        keyRef.current = keyState;
        actRef.current = handleAction;
    });
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            const el = e.target as HTMLElement | null;
            if (e.metaKey || e.ctrlKey || e.altKey) return;
            if (el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT", "BUTTON"].includes(el.tagName))) return;
            // The cookie banner is a non-modal dialog; only a real one (confirm, edit) blocks the keys.
            if (document.querySelector('[role="dialog"]:not([data-nonmodal])')) return;
            const { requests: list, focusedId: current, processing: busy, edits: open } = keyRef.current;
            const key = e.key.toLowerCase();
            const index = list.findIndex(r => r.id === current);
            if (key === "j" || key === "k") {
                if (list.length === 0) return;
                const next = key === "j" ? Math.min(index + 1, list.length - 1) : Math.max(index - 1, 0);
                const target = list[next]!.id;
                setFocusedId(target);
                const card = Array.from(document.querySelectorAll<HTMLElement>("[data-approval-id]")).find(n => n.dataset["approvalId"] === target);
                card?.scrollIntoView?.({ block: "nearest" });
                card?.focus({ preventScroll: true }); // screen readers follow the highlighted message
                return;
            }
            const req = list[index];
            if (!req || busy) return;
            if (key === "r") {
                // Rejecting is final, and the focused message may be scrolled off screen: ask first.
                confirmAction("Reject this request?", "Reject").then(ok => { if (ok) actRef.current(req.id, "REJECT"); });
            } else if (key === "a") {
                const what = req.actionType === "MESSAGE_SEND" ? "Approve and send this message?" : "Approve this request?";
                confirmAction(what, "Approve").then(ok => { if (ok) actRef.current(req.id, "APPROVE"); });
            } else if (key === "e" && req.actionType === "MESSAGE_SEND" && req.payload?.body && !open[req.id]) {
                setEdits(cur => ({ ...cur, [req.id]: { subject: req.payload?.subject, body: req.payload?.body ?? "" } }));
            }
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, []);

    if (loading) return <div className="p-8 text-foreground">Loading approvals...</div>;

    return (
        <div className="space-y-8 max-w-5xl">
            <div className="flex items-start justify-between gap-4">
                <SectionHeader
                    title="Approval Inbox"
                    subtitle="Review and authorize sensitive actions requested by your team."
                />
                <BreakerPill state={breakerState} />
            </div>

            {requests.length === 0 ? (
                <GlassCard className="p-12 text-center flex flex-col items-center justify-center opacity-70">
                    <Check className="w-12 h-12 text-success mb-4" />
                    <h2 className="text-xl font-bold text-foreground">All Caught Up!</h2>
                    <p className="text-muted-foreground">No pending approval requests found.</p>
                </GlassCard>
            ) : (
                <div className="grid gap-4">
                    {requests.some((r) => CAPSULE_ACTIONS.has(r.actionType)) && (
                        <div className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/5 p-3 text-sm text-foreground">
                            <Info className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
                            <p>
                                Before approving the next email to someone, open its <span className="font-medium">Context before you approve</span>: what they said so far,
                                who the campaign targets and how this person likes to be written to. Edit the email if it does not fit.
                            </p>
                        </div>
                    )}
                    <p className="text-xs text-muted-foreground">Keys: J / K move, A approve, R reject, E edit.</p>
                    {selectable.length > 1 && (
                        <div className="flex flex-wrap items-center gap-3 text-sm">
                            <label className="flex items-center gap-2 text-muted-foreground">
                                <input
                                    type="checkbox"
                                    checked={picked.length === selectable.length}
                                    onChange={(e) => setSelected(e.target.checked ? new Set(selectable.map(r => r.id)) : new Set())}
                                />
                                Select all messages ({selectable.length})
                            </label>
                            {picked.length > 0 && (
                                <>
                                    <button
                                        disabled={bulkBusy || !!processing}
                                        data-write onClick={() => handleBulk("APPROVE")}
                                        className="px-4 py-1.5 rounded-lg bg-success text-primary-foreground hover:bg-success/90 disabled:opacity-50 font-medium"
                                    >
                                        {bulkBusy ? "Working..." : `Approve ${picked.length}`}
                                    </button>
                                    <button
                                        disabled={bulkBusy || !!processing}
                                        data-write onClick={() => handleBulk("REJECT")}
                                        className="px-4 py-1.5 rounded-lg border border-destructive/30 text-destructive hover:bg-destructive/10 disabled:opacity-50 font-medium"
                                    >
                                        Reject {picked.length}
                                    </button>
                                </>
                            )}
                        </div>
                    )}
                    {requests.map((req) => (
                        <GlassCard key={req.id} data-approval-id={req.id} tabIndex={-1} aria-current={focusedId === req.id ? "true" : undefined} className={`focus:outline-none p-6 flex flex-col md:flex-row gap-6 items-start md:items-center justify-between group hover:border-primary/30 transition-all ${focusedId === req.id ? "ring-2 ring-primary/60" : ""}`}>
                            <div className="flex gap-4 items-start">
                                {selectable.length > 1 && (
                                    <input
                                        type="checkbox"
                                        aria-label="Select this message"
                                        className="mt-3"
                                        disabled={!selectable.some(r => r.id === req.id)}
                                        checked={selected.has(req.id) && selectable.some(r => r.id === req.id)}
                                        onChange={() => toggleSelected(req.id)}
                                    />
                                )}
                                <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center text-primary font-bold border border-primary/30">
                                    {req.requester?.name?.charAt(0) || "U"}
                                </div>
                                <div>
                                    <div className="flex items-center gap-2 mb-1">
                                        <h2 className="font-bold text-foreground text-lg">{formatAction(req.actionType)}</h2>
                                        <span className="px-2 py-0.5 rounded-full bg-warning/10 text-warning text-xs border border-warning/20 flex items-center gap-1">
                                            <Clock className="w-3 h-3" /> Pending
                                        </span>
                                        <TierBadge tier={req.tier} />
                                        <ExpiryBadge autoDenyAt={req.autoDenyAt ?? null} />
                                    </div>
                                    <p className="text-muted-foreground text-sm mb-2">
                                        Requested by <span className="text-foreground">{req.requester?.name || "System"}</span> on {new Date(req.createdAt).toLocaleDateString()}
                                    </p>
                                    {req.actionType === "MESSAGE_SEND" && req.payload?.body && (
                                        <div className="bg-muted p-3.5 rounded-lg border border-border text-sm space-y-2 mt-2">
                                            {edits[req.id] ? (
                                                <>
                                                    {req.payload.subject !== undefined && (
                                                        <input
                                                            aria-label="Subject"
                                                            value={edits[req.id].subject ?? ""}
                                                            onChange={(e) => setEdits((cur) => ({ ...cur, [req.id]: { ...cur[req.id], subject: e.target.value } }))}
                                                            className="w-full bg-background border border-border rounded px-2.5 py-1.5 text-xs text-foreground"
                                                        />
                                                    )}
                                                    <textarea
                                                        aria-label="Message"
                                                        rows={8}
                                                        value={edits[req.id].body}
                                                        onChange={(e) => setEdits((cur) => ({ ...cur, [req.id]: { ...cur[req.id], body: e.target.value } }))}
                                                        className="w-full bg-background border border-border rounded px-2.5 py-2 text-xs text-foreground font-mono"
                                                    />
                                                    <button
                                                        type="button"
                                                        onClick={() => setEdits((cur) => { const { [req.id]: _removed, ...rest } = cur; return rest; })}
                                                        className="text-xs text-muted-foreground underline"
                                                    >
                                                        Discard changes
                                                    </button>
                                                </>
                                            ) : (
                                                <>
                                                    {req.payload.subject && (
                                                        <div className="text-xs font-bold uppercase tracking-wider text-primary">
                                                            Subject: <span className="text-foreground font-semibold normal-case">{req.payload.subject}</span>
                                                        </div>
                                                    )}
                                                    <div className="text-foreground text-xs leading-relaxed bg-background p-2.5 rounded border border-border font-mono whitespace-pre-wrap">
                                                        {req.payload.body}
                                                    </div>
                                                    <button data-write
                                                        type="button"
                                                        onClick={() => setEdits((cur) => ({ ...cur, [req.id]: { subject: req.payload?.subject, body: req.payload?.body ?? "" } }))}
                                                        className="text-xs text-primary underline"
                                                    >
                                                        Edit before approving
                                                    </button>
                                                </>
                                            )}
                                        </div>
                                    )}
                                    {req.actionType !== "MESSAGE_SEND" && req.payload?.subject && (
                                        <div className="bg-muted p-3.5 rounded-lg border border-border text-sm space-y-1.5 mt-2">
                                            <div className="text-xs font-bold uppercase tracking-wider text-primary">
                                                Subject: <span className="text-foreground font-semibold normal-case">{req.payload.subject}</span>
                                            </div>
                                            {req.payload.recipient && (
                                                <div className="text-xs text-muted-foreground">
                                                    To: <span className="text-foreground">{req.payload.recipient}</span>
                                                </div>
                                            )}
                                            {req.payload.body && (
                                                <div className={`text-foreground text-xs leading-relaxed ${req.actionType === "CONTENT_POST_PUBLISH" ? "" : "line-clamp-3"} bg-background p-2.5 rounded border border-border font-mono whitespace-pre-wrap`}>
                                                    {req.payload.body}
                                                </div>
                                            )}
                                            {req.payload.mediaUrls && req.payload.mediaUrls.length > 0 && (
                                                <div className="flex flex-wrap gap-2">
                                                    {req.payload.mediaUrls.map((url) => (
                                                        <img key={url} src={url} alt="" className="h-16 w-16 rounded border border-border object-cover" />
                                                    ))}
                                                </div>
                                            )}
                                        </div>
                                    )}
                                    {isFlaggedHold(req.reason, req.payload) && (
                                        <div role="alert" className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm text-foreground flex gap-2 mt-2">
                                            <AlertCircle className="w-4 h-4 text-warning shrink-0 mt-0.5" />
                                            <span><span className="font-semibold">Held for a check.</span> {req.reason} It is left out of bulk approve; open it and decide on its own.</span>
                                        </div>
                                    )}
                                    {req.reason && !req.payload?.subject && !isFlaggedHold(req.reason, req.payload) && (
                                        <div className="bg-muted p-3 rounded-lg border border-border text-sm text-foreground flex gap-2 mt-2">
                                            <AlertCircle className="w-4 h-4 text-muted-foreground shrink-0 mt-0.5" />
                                            "{req.reason}"
                                        </div>
                                    )}
                                    {CAPSULE_ACTIONS.has(req.actionType) && <ContextCapsule approvalId={req.id} />}
                                </div>
                            </div>

                            <div className="flex gap-3 w-full md:w-auto">
                                <button
                                    disabled={!!processing}
                                    data-write onClick={() => handleAction(req.id, "REJECT")}
                                    className="flex-1 md:flex-none px-4 py-2 rounded-lg border border-destructive/30 text-destructive hover:bg-destructive/10 transition-colors disabled:opacity-50 text-sm font-medium"
                                >
                                    Reject
                                </button>
                                <button
                                    disabled={!!processing}
                                    data-write onClick={() => handleAction(req.id, "APPROVE")}
                                    className="flex-1 md:flex-none px-6 py-2 rounded-lg bg-success text-primary-foreground hover:bg-success/90 transition-all disabled:opacity-50 disabled:shadow-none text-sm font-medium flex items-center justify-center gap-2"
                                >
                                    {processing === req.id ? "Processing..." : (
                                        <>
                                            <Check className="w-4 h-4" /> Approve
                                        </>
                                    )}
                                </button>
                            </div>
                        </GlassCard>
                    ))}
                </div>
            )}

            {needsAttention.length > 0 && (
                <div className="space-y-3">
                    <SectionHeader
                        title="Needs attention"
                        subtitle="These messages wait for you. Most were not sent, but some may have been, so read the reason first. Then retry the draft, write it yourself, or skip the step."
                    />
                    <div className="grid gap-3">
                        {needsAttention.map((item) => (
                            <GlassCard key={item.id} className="p-4 flex items-start gap-3 border-destructive/20">
                                <AlertCircle className="w-4 h-4 text-destructive shrink-0 mt-1" />
                                <div className="text-sm">
                                    <div className="text-foreground font-medium">
                                        {item.leadName || item.leadEmail || "A lead"}
                                        {item.channel && <span className="ml-2 text-xs uppercase tracking-wide text-muted-foreground">{item.channel}</span>}
                                    </div>
                                    <p className="text-muted-foreground">{item.reason}</p>
                                    <p className="text-xs text-muted-foreground mt-1">{new Date(item.createdAt).toLocaleString()}</p>
                                    {writing === item.id && (
                                        <div className="mt-3 space-y-2">
                                            {item.channel === "EMAIL" && (
                                                <input
                                                    value={drafts[item.id]?.subject ?? ""}
                                                    onChange={(e) => setDrafts(d => ({ ...d, [item.id]: { subject: e.target.value, body: d[item.id]?.body ?? "" } }))}
                                                    placeholder="Subject"
                                                    className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                                                />
                                            )}
                                            <textarea
                                                value={drafts[item.id]?.body ?? ""}
                                                onChange={(e) => setDrafts(d => ({ ...d, [item.id]: { subject: d[item.id]?.subject ?? "", body: e.target.value } }))}
                                                placeholder="Write the message"
                                                rows={6}
                                                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                                            />
                                            <button
                                                disabled={!!processing || !drafts[item.id]?.body?.trim()}
                                                data-write onClick={() => handleAttention(item, "WRITE")}
                                                className="px-4 py-2 rounded-lg bg-success text-primary-foreground hover:bg-success/90 disabled:opacity-50 text-sm font-medium"
                                            >
                                                Send this message
                                            </button>
                                        </div>
                                    )}
                                    <div className="flex flex-wrap gap-2 mt-3">
                                        {item.canRetry && (
                                            <>
                                                <button
                                                    disabled={!!processing}
                                                    data-write onClick={() => handleAttention(item, "RETRY")}
                                                    className="px-3 py-1.5 rounded-lg border border-border hover:bg-muted transition-colors disabled:opacity-50 text-xs font-medium"
                                                >
                                                    Retry generation
                                                </button>
                                                <button
                                                    disabled={!!processing}
                                                    onClick={() => setWriting(writing === item.id ? null : item.id)}
                                                    className="px-3 py-1.5 rounded-lg border border-border hover:bg-muted transition-colors disabled:opacity-50 text-xs font-medium"
                                                >
                                                    Write manually
                                                </button>
                                            </>
                                        )}
                                        {item.canResend && (
                                            <button
                                                disabled={!!processing}
                                                data-write onClick={() => handleAttention(item, "RESEND")}
                                                className="px-3 py-1.5 rounded-lg border border-border hover:bg-muted transition-colors disabled:opacity-50 text-xs font-medium"
                                            >
                                                Send again
                                            </button>
                                        )}
                                        <button
                                            disabled={!!processing}
                                            data-write onClick={() => handleAttention(item, "SKIP")}
                                            className="px-3 py-1.5 rounded-lg border border-destructive/30 text-destructive hover:bg-destructive/10 transition-colors disabled:opacity-50 text-xs font-medium"
                                        >
                                            Skip step
                                        </button>
                                    </div>
                                </div>
                            </GlassCard>
                        ))}
                    </div>
                </div>
            )}

            <ApprovalRecord />

            <StalledNudgeList
                header={
                    <SectionHeader
                        title="Stalled Funnel Nudges"
                        subtitle="Overseer-flagged sequence enrollments that have gone quiet — advisory only, nothing here executes automatically."
                    />
                }
            />
        </div>
    );
}

// Plain-word names for action types whose raw name reads badly.
const ACTION_LABELS: Record<string, string> = { CONTENT_POST_PUBLISH: "Publish post" };

function formatAction(action: string) {
    if (ACTION_LABELS[action]) return ACTION_LABELS[action];
    return action.replace(/_/g, " ").toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
}
