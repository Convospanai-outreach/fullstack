"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import useSWR from "swr";
import { toast } from "sonner";
import { formatDistanceToNow, format } from "date-fns";
import { CheckCircle2, Send } from "lucide-react";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { GlassCard } from "@/components/ui/GlassCard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { getBrowserApiUrl } from "@/lib/api/browserBase";
import ApprovalsPage from "../approvals/page";
import { HeldEmails, type HeldEmail } from "@/components/inbox/HeldEmails";
import { FollowUpPlan, ReplyOutbox } from "@/components/inbox/FollowUpPlan";
import { LostReason } from "@/components/inbox/LostReason";

interface InboxReply {
    id: string;
    leadId: string;
    leadName: string | null;
    canScheduleReply?: boolean;
    followUpNeedsDecision?: boolean;
    company: string | null;
    email: string | null;
    outcome: string | null;
    pipelineState: string;
    lostAt: string | null;
    platform: string;
    subject: string | null;
    campaignName: string | null;
    sequenceName: string | null;
    snippet: string;
    handle: string | null; // Instagram @username, for DMs
    replyWindowEndsAt: string | null; // Instagram/Facebook/WhatsApp: replies are allowed until then
    isRead: boolean;
    sentimentScore: number | null;
    createdAt: string;
    suggestion: ReplySuggestion | null;
}

// AI suggestion only: nothing is applied until the rep clicks an outcome or sends a reply.
interface ReplySuggestion {
    classification: string;
    suggestedOutcome: string | null;
    askedNotToContact: boolean;
    confidence: number;
    reasoning: string | null;
    suggestedReply: string | null;
}

interface InboxMeeting {
    id: string;
    title: string;
    startTime: string;
    lead: { fullName: string | null; company: string | null } | null;
}

interface InboxResponse {
    replies: { items: InboxReply[]; page: number; limit: number; total: number };
    meetings: InboxMeeting[];
    counts: { unreadReplies: number; openNudges: number; meetingsToday: number };
}

interface ThreadResponse {
    lead: { id: string; fullName: string | null; company: string | null; email: string | null; replyOutcome: string | null; pipelineState: string; lostReason: string | null; lostNote: string | null };
    messages: { id: string; direction: string; platform?: string; sender: string | null; text: string; createdAt: string; deliveryStatus?: string }[];
}

type Tab = "replies" | "approvals" | "held" | "outbox";
type ReplySettings = { scheduledReplies: boolean; delayChoices: number[]; followUpPlans: boolean };

const PAGE_SIZE = 20;

const OUTCOMES = [
    { value: "interested", label: "Interested" },
    { value: "not_interested", label: "Not interested" },
    { value: "meeting_booked", label: "Meeting booked" },
    { value: "wrong_person", label: "Wrong person" },
] as const;

const fetcher = async (url: string) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || "Request failed");
    return res.json();
};

async function postJson(path: string, body?: unknown) {
    const res = await fetch(getBrowserApiUrl(path), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body ?? {}),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.error || "Request failed");
    return data;
}

// What Meta's receipts say happened to a WhatsApp message we sent.
const DELIVERY_LABEL: Record<string, string> = { sent: "Sent", delivered: "Delivered", read: "Read", failed: "Not delivered" };
// Instagram/Facebook DMs (creator funnel) and WhatsApp. Meta allows free-text replies for 24 hours after the
// person's last message, and Instagram text must be 1,000 bytes or less; the API enforces both too.
const SOCIAL_LABEL: Record<string, string> = { INSTAGRAM: "Instagram", FACEBOOK: "Facebook", WHATSAPP: "WhatsApp" };
const INSTAGRAM_MAX_BYTES = 1000;

function displayName(reply: InboxReply) {
    const social = SOCIAL_LABEL[reply.platform];
    return reply.leadName || reply.handle || reply.email || (social ? `${social} contact` : "Unknown lead");
}

function outcomeLabel(outcome: string | null) {
    return OUTCOMES.find((o) => o.value === outcome)?.label ?? null;
}

const SUGGESTION_LABELS: Record<string, string> = {
    INTERESTED: "Looks interested",
    NOT_INTERESTED: "Looks not interested",
    OOO: "Out of office",
    QUESTION: "Asked a question",
    DNC: "Asked not to be contacted",
    UNSURE: "Could not be read automatically",
};

function SentimentDot({ score }: { score: number | null }) {
    const tone = score == null ? "bg-muted-foreground/40" : score >= 0.3 ? "bg-success" : score <= -0.3 ? "bg-destructive" : "bg-warning";
    const label = score == null ? "Sentiment not scored" : `Sentiment ${score.toFixed(1)}`;
    return <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${tone}`} title={label} aria-label={label} />;
}

function AllClear() {
    return (
        <GlassCard className="p-12 text-center flex flex-col items-center justify-center">
            <CheckCircle2 className="w-10 h-10 text-success mb-3" />
            <p className="text-foreground font-medium">All clear. Nothing needs you right now.</p>
            <Link href="/campaigns" className="mt-2 text-sm text-primary hover:underline">
                Go to Campaigns
            </Link>
        </GlassCard>
    );
}

// WhatsApp receipts arrive after the send, so an open conversation that holds WhatsApp is read again.
// Outside the component on purpose: SWR restarts its timer whenever this function changes. Before the
// first load it answers 30s too, or SWR would never start the timer.
const threadRefresh = (latest?: ThreadResponse) => (latest && !latest.messages.some((message) => message.platform === "WHATSAPP") ? 0 : 30_000);

function ThreadPane({ reply, onChanged, replySettings }: { reply: InboxReply; onChanged: () => void; replySettings: ReplySettings | undefined }) {
    const { data: thread, error, mutate } = useSWR<ThreadResponse>(getBrowserApiUrl(`/inbox/thread/${reply.leadId}`), fetcher, { refreshInterval: threadRefresh });
    const scheduledPath = `/inbox/replies/${reply.id}/reply`;
    const { data: scheduledState, mutate: refreshSchedule } = useSWR<{ scheduled: { status: string; sendAt: string } | null }>(
        reply.platform === "EMAIL" ? getBrowserApiUrl(scheduledPath) : null, fetcher, { refreshInterval: 30_000 },
    );
    const scheduled = scheduledState?.scheduled;
    const queued = scheduled?.status === "queued" || scheduled?.status === "pending";
    const dispatching = scheduled?.status === "running" || scheduled?.status === "processing";
    const terminalScheduleLabel = scheduled?.status === "succeeded" ? "Scheduled reply sent"
        : scheduled?.status === "dead_lettered" ? "Scheduled reply failed. Review the thread before trying again."
        : scheduled?.status === "cancelled" ? "Scheduled reply cancelled"
        : scheduled?.status === "skipped" ? "Scheduled reply skipped. Review the thread before sending."
        : null;

    useEffect(() => {
        if (scheduled?.status === "succeeded") void mutate();
    }, [mutate, scheduled?.status]);
    const [draft, setDraft] = useState("");
    const [requestedDelay, setScheduleInHours] = useState(0);
    const canScheduleReply = reply.canScheduleReply && (replySettings?.scheduledReplies ?? true);
    const allowedDelays = replySettings?.delayChoices ?? [1, 24];
    const scheduleInHours = canScheduleReply && allowedDelays.includes(requestedDelay) ? requestedDelay : 0;
    const [sending, setSending] = useState(false);
    const [marking, setMarking] = useState<string | null>(null);
    const [openedAt] = useState(() => Date.now());
    const socialLabel = SOCIAL_LABEL[reply.platform];
    const windowOpen = reply.replyWindowEndsAt !== null && new Date(reply.replyWindowEndsAt).getTime() > openedAt;
    const draftBytes = new TextEncoder().encode(draft).length;
    const tooLong = reply.platform === "INSTAGRAM" && draftBytes > INSTAGRAM_MAX_BYTES;

    const sendReply = async () => {
        if (!draft.trim()) return;
        setSending(true);
        try {
            const result = await postJson(scheduledPath, { content: draft, ...(reply.platform === "EMAIL" && scheduleInHours ? { scheduleInHours } : {}) });
            setDraft("");
            setScheduleInHours(0);
            toast.success(result?.pendingApproval ? "Sent for approval. It goes out once approved." : result?.scheduled ? "Reply scheduled" : "Reply sent");
            if (result?.scheduled) void refreshSchedule({ scheduled: result });
            mutate();
            onChanged();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to send reply");
        } finally {
            setSending(false);
        }
    };

    const cancelReply = async () => {
        try {
            const response = await fetch(getBrowserApiUrl(scheduledPath), { method: "DELETE" });
            if (!response.ok) throw new Error("The reply could not be cancelled.");
            await refreshSchedule();
            toast.success("Scheduled reply cancelled");
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "Could not cancel the reply");
            void refreshSchedule();
        }
    };

    const markOutcome = async (outcome: string) => {
        setMarking(outcome);
        try {
            await postJson(`/inbox/replies/${reply.id}/mark`, { outcome });
            toast.success(`Marked ${outcomeLabel(outcome)?.toLowerCase()}. Follow-ups for this lead are stopped.`);
            mutate();
            onChanged();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to save outcome");
        } finally {
            setMarking(null);
        }
    };

    const saveLostReason = async (lost: { reason: string; note?: string }) => {
        try {
            await postJson(`/inbox/replies/${reply.id}/lost-reason`, lost);
            toast.success("Reason saved.");
            await mutate();
            return true;
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to save the reason");
            return false;
        }
    };

    const markDoNotContact = async () => {
        setMarking("do_not_contact");
        try {
            await postJson(`/inbox/replies/${reply.id}/do-not-contact`, {});
            toast.success("Added to the do-not-contact list and marked not interested. Follow-ups for this lead are stopped.");
            mutate();
            onChanged();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to add to the do-not-contact list");
        } finally {
            setMarking(null);
        }
    };

    const reopenAsHot = async () => {
        setMarking("reopen");
        try {
            const res = await fetch(getBrowserApiUrl(`/pipeline/leads/${reply.leadId}`), {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ status: "HOT" }),
            });
            if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || "Failed to reopen the lead");
            toast.success("Reopened as Hot.");
            onChanged();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to reopen the lead");
        } finally {
            setMarking(null);
        }
    };

    const lead = thread?.lead;
    const currentOutcome = outcomeLabel(lead?.replyOutcome ?? reply.outcome);
    // Once the rep has set an outcome the suggestion is spent: don't keep offering its stale draft.
    const suggestion = lead?.replyOutcome || reply.outcome ? null : reply.suggestion;
    // The outcome that closed the lead stays on it, so a reply written after that goes by what the AI read in it.
    const wroteBackInterested = reply.suggestion?.suggestedOutcome === "interested" && reply.lostAt !== null && new Date(reply.createdAt) > new Date(reply.lostAt);
    const canReopen = reply.pipelineState === "CLOSED_LOST" && (reply.outcome === "interested" || wroteBackInterested);

    return (
        <GlassCard className="p-0 flex flex-col min-h-[520px]">
            <div className="border-b border-border p-5">
                <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-lg font-semibold text-foreground">{displayName(reply)}</h3>
                    {socialLabel && <Badge variant="outline">{socialLabel}</Badge>}
                    {currentOutcome && <Badge variant="info">{currentOutcome}</Badge>}
                </div>
                <p className="text-sm text-muted-foreground">
                    {[reply.handle, reply.company, reply.email].filter(Boolean).join(" · ")}
                </p>
                {(reply.campaignName || reply.sequenceName) && (
                    <p className="mt-1 text-xs text-muted-foreground">
                        {[reply.campaignName, reply.sequenceName].filter(Boolean).join(" / ")}
                    </p>
                )}
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto p-5 max-h-[420px]">
                {error && <p className="text-sm text-destructive">Couldn&apos;t load this conversation.</p>}
                {!thread && !error && <p className="text-sm text-muted-foreground">Loading conversation...</p>}
                {thread?.messages.map((message) => {
                    const outbound = message.direction === "OUTBOUND";
                    return (
                        <div key={message.id} className={`flex ${outbound ? "justify-end" : "justify-start"}`}>
                            <div className={`max-w-[85%] rounded-xl px-4 py-2.5 text-sm ${outbound ? "bg-primary/10 text-foreground" : "bg-muted text-foreground"}`}>
                                <p className="whitespace-pre-wrap break-words">{message.text}</p>
                                <p className="mt-1 text-[11px] text-muted-foreground">
                                    {outbound ? message.sender || "You" : "Them"} · {message.platform === "WHATSAPP" && "WhatsApp · "}{format(new Date(message.createdAt), "d MMM, h:mm a")}
                                    {DELIVERY_LABEL[message.deliveryStatus ?? ""] && ` · ${DELIVERY_LABEL[message.deliveryStatus!]}`}
                                </p>
                            </div>
                        </div>
                    );
                })}
            </div>

            <div className="border-t border-border p-5 space-y-3">
                {canReopen && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 p-3 text-sm text-foreground">
                        This lead was closed as lost.
                        <Button size="sm" disabled={!!marking} data-write onClick={reopenAsHot}>{marking === "reopen" ? "Saving..." : "Reopen as Hot"}</Button>
                    </div>
                )}
                {suggestion && (
                    <div className="rounded-lg border border-border bg-muted/40 p-3 text-sm space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                            <Badge variant="info">AI suggestion</Badge>
                            <span className="font-medium text-foreground">{SUGGESTION_LABELS[suggestion.classification] ?? suggestion.classification}</span>
                            {suggestion.classification !== "UNSURE" && <span className="text-xs text-muted-foreground">{Math.round(suggestion.confidence * 100)}% confident</span>}
                        </div>
                        {suggestion.askedNotToContact && (
                            <div className="flex flex-wrap items-center gap-2">
                                <p className="text-xs text-muted-foreground">They asked not to be contacted. Nothing is done until you click.</p>
                                <Button variant="destructive" size="sm" disabled={!!marking} onClick={markDoNotContact}>
                                    {marking === "do_not_contact" ? "Saving..." : "Do not contact"}
                                </Button>
                            </div>
                        )}
                        {suggestion.reasoning && <p className="text-xs text-muted-foreground">{suggestion.reasoning}</p>}
                        {suggestion.suggestedReply && reply.platform === "EMAIL" && (
                            <Button variant="ghost" size="sm" onClick={() => setDraft(suggestion.suggestedReply ?? "")}>
                                Use suggested reply
                            </Button>
                        )}
                    </div>
                )}
                <div className="flex flex-wrap gap-2">
                    {OUTCOMES.map((outcome) => (
                        <Button
                            key={outcome.value}
                            variant={lead?.replyOutcome === outcome.value ? "default" : "outline"}
                            className={suggestion?.suggestedOutcome === outcome.value && lead?.replyOutcome !== outcome.value ? "ring-2 ring-primary/50" : undefined}
                            title={suggestion?.suggestedOutcome === outcome.value ? "Suggested by AI" : undefined}
                            size="sm"
                            disabled={!!marking}
                            onClick={() => markOutcome(outcome.value)}
                        >
                            {marking === outcome.value ? "Saving..." : outcome.label}
                        </Button>
                    ))}
                </div>
                {lead?.replyOutcome === "not_interested" && lead.pipelineState === "CLOSED_LOST" && !canReopen && (
                    <LostReason saved={{ reason: lead.lostReason, note: lead.lostNote }} onSave={saveLostReason} />
                )}
                {reply.platform === "EMAIL" ? (
                    <>
                        <Textarea
                            value={draft}
                            onChange={(e) => setDraft(e.target.value)}
                            placeholder="Write a reply. It goes out from the mailbox that sent the original email."
                            maxLength={2200}
                            rows={4}
                        />
                        {scheduled && (queued || dispatching || terminalScheduleLabel) && (
                            <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                                <span>{queued ? `Scheduled for ${format(new Date(scheduled.sendAt), "d MMM, h:mm a")}` : dispatching ? "Sending scheduled reply…" : terminalScheduleLabel}</span>
                                {queued && <Button variant="outline" size="sm" data-write onClick={cancelReply}>Cancel scheduled reply</Button>}
                            </div>
                        )}
                        <div className="flex flex-wrap justify-end gap-2">
                            {canScheduleReply && <select aria-label="Reply timing" value={scheduleInHours} disabled={queued || dispatching || sending} onChange={(event) => setScheduleInHours(Number(event.target.value))}
                                className="rounded border border-border bg-background px-2 text-sm">
                                <option value={0}>Send now</option>
                                {allowedDelays.map(delay => <option key={delay} value={delay}>In {delay} {delay === 1 ? "hour" : "hours"} (Resend)</option>)}
                            </select>}
                            <Button onClick={sendReply} disabled={sending || !draft.trim() || queued || dispatching}>
                                <Send className="w-4 h-4 mr-2" />
                                {sending ? "Saving..." : scheduleInHours ? "Approve and schedule" : "Send reply"}
                            </Button>
                        </div>
                    </>
                ) : socialLabel && windowOpen ? (
                    <>
                        <Textarea
                            value={draft}
                            onChange={(e) => setDraft(e.target.value)}
                            placeholder={`Write a reply. It's sent as a ${socialLabel} message.`}
                            maxLength={2200}
                            rows={4}
                        />
                        <div className="flex items-center justify-between gap-3">
                            <p className={`text-xs ${tooLong ? "text-destructive" : "text-muted-foreground"}`}>
                                {reply.platform === "INSTAGRAM" && `${draftBytes} / ${INSTAGRAM_MAX_BYTES} bytes · `}
                                You can reply until {format(new Date(reply.replyWindowEndsAt as string), "d MMM, h:mm a")}
                            </p>
                            <Button onClick={sendReply} disabled={sending || !draft.trim() || tooLong}>
                                <Send className="w-4 h-4 mr-2" />
                                {sending ? "Sending..." : "Send reply"}
                            </Button>
                        </div>
                    </>
                ) : socialLabel ? (
                    <p className="text-xs text-muted-foreground">
                        {socialLabel} only allows replies within 24 hours of the person&apos;s last message. You can reply once they message you again.
                    </p>
                ) : (
                    <p className="text-xs text-muted-foreground">Replying from the inbox is available for email, Instagram, Facebook and WhatsApp conversations.</p>
                )}
            </div>
        </GlassCard>
    );
}

export default function InboxPage() {
    // ?tab=approvals deep-links here; /approvals redirects to it. ?reply=<id> opens that thread.
    const router = useRouter();
    const searchParams = useSearchParams();
    const tabParam = searchParams?.get("tab");
    const tab: Tab = tabParam === "approvals" || tabParam === "held" || tabParam === "outbox" ? tabParam : "replies";
    const replyParam = searchParams?.get("reply") ?? null;
    const setTab = (next: Tab) => router.replace(next === "replies" ? "/inbox" : `/inbox?tab=${next}`);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const openedReplyLink = useRef<string | null>(null);
    const [olderReplies, setOlderReplies] = useState<InboxReply[]>([]);
    const [loadingMore, setLoadingMore] = useState(false);
    const { data, error, mutate } = useSWR<InboxResponse>(getBrowserApiUrl(`/inbox?page=1&limit=${PAGE_SIZE}`), fetcher);
    const { data: replyFlow } = useSWR<{ settings: ReplySettings }>(getBrowserApiUrl("/settings/replies"), fetcher);
    const { data: approvals } = useSWR<{ requests: unknown[] }>("/api/approvals", fetcher);
    const { data: held, error: heldError, mutate: refreshHeld } = useSWR<{ items: HeldEmail[]; total?: number }>(getBrowserApiUrl("/inbox/held-emails"), fetcher);
    const heldAction = (action: "approve" | "retry") => async (runId: string) => {
        await postJson(`/inbox/held-emails/${runId}/${action}`);
        toast.success(action === "approve" ? "Approved. It will send shortly." : "Checking again. It will send shortly if nothing is missing.");
        await refreshHeld();
    };

    const firstPage = data?.replies.items ?? [];
    const pagedReplies = [...firstPage, ...olderReplies.filter((r) => !firstPage.some((f) => f.id === r.id))];
    const linkedPageReply = pagedReplies.find((reply) => reply.id === replyParam);
    const { data: linkedData, error: linkedError, mutate: mutateLinkedReply } = useSWR<{ reply: InboxReply }>(
        tab === "replies" && replyParam && !linkedPageReply
            ? getBrowserApiUrl(`/inbox?replyId=${encodeURIComponent(replyParam)}`) : null,
        fetcher,
    );
    const linkedReply = linkedPageReply ?? linkedData?.reply;
    const replies = linkedData?.reply && !linkedPageReply ? [linkedData.reply, ...pagedReplies] : pagedReplies;
    const selected = replies.find((r) => r.id === selectedId) ?? null;
    const hasMore = !!data && pagedReplies.length < data.replies.total;

    const refresh = () => {
        setOlderReplies([]);
        mutate();
        void mutateLinkedReply();
    };

    const selectReply = useCallback(async (reply: InboxReply) => {
        setSelectedId(reply.id);
        if (reply.isRead) return;
        try {
            await postJson(`/inbox/replies/${reply.id}/read`);
            setOlderReplies((current) => current.map((r) => (r.id === reply.id ? { ...r, isRead: true } : r)));
            mutate();
            void mutateLinkedReply((current) => current?.reply.id === reply.id
                ? { reply: { ...current.reply, isRead: true } } : current, { revalidate: false });
        } catch {
            // Non-critical: the reply stays bold until the next refresh.
        }
    }, [mutate, mutateLinkedReply]);

    useEffect(() => {
        if (!replyParam) { openedReplyLink.current = null; return; }
        if (tab !== "replies" || linkedReply?.id !== replyParam || openedReplyLink.current === replyParam) return;
        openedReplyLink.current = replyParam;
        void selectReply(linkedReply);
    }, [tab, replyParam, linkedReply, selectReply]);

    const loadMore = async () => {
        if (!data) return;
        setLoadingMore(true);
        try {
            const page = Math.floor(pagedReplies.length / PAGE_SIZE) + 1;
            const next: InboxResponse = await fetcher(getBrowserApiUrl(`/inbox?page=${page}&limit=${PAGE_SIZE}`));
            setOlderReplies((current) => [...current, ...next.replies.items]);
        } catch {
            toast.error("Couldn't load more replies");
        } finally {
            setLoadingMore(false);
        }
    };

    const counts = data?.counts;

    return (
        <div className="space-y-6 max-w-6xl">
            <SectionHeader title="Inbox" subtitle="Replies to answer and actions waiting for your approval." />

            <Tabs value={tab} onValueChange={(value) => setTab(value as Tab)}>
                <TabsList>
                    <TabsTrigger value="replies">Replies ({counts?.unreadReplies ?? 0})</TabsTrigger>
                    <TabsTrigger value="approvals">Approvals ({approvals?.requests?.length ?? 0})</TabsTrigger>
                    <TabsTrigger value="outbox">Outbox</TabsTrigger>
                    <TabsTrigger value="held">Held emails{held ? ` (${held.total ?? held.items.length})` : ""}</TabsTrigger>
                </TabsList>
            </Tabs>

            {replyFlow?.settings.followUpPlans === false && (
                <p role="status" className="rounded border border-border bg-muted p-3 text-sm">Follow-up plans are off in <Link href="/settings/replies" className="text-primary underline">Replies &amp; Follow-ups</Link>.</p>
            )}
            {tab === "outbox" && <ReplyOutbox />}
            {tab === "approvals" && <ApprovalsPage />}

            {tab === "held" && heldError && (
                <GlassCard className="p-6 text-sm text-destructive">Couldn&apos;t load held emails: {heldError.message}</GlassCard>
            )}
            {tab === "held" && !heldError && !held && <GlassCard className="p-6 text-sm text-muted-foreground">Loading held emails...</GlassCard>}
            {tab === "held" && held && <HeldEmails items={held.items} total={held.total} onApprove={heldAction("approve")} onRetry={heldAction("retry")} />}

            {tab === "replies" && error && (
                <GlassCard className="p-6 text-sm text-destructive">Couldn&apos;t load your inbox: {error.message}</GlassCard>
            )}
            {tab === "replies" && linkedError && !linkedReply && (
                <GlassCard className="p-6 text-sm text-destructive">Couldn&apos;t open the linked reply: {linkedError.message}</GlassCard>
            )}
            {tab === "replies" && !data && !error && !linkedReply && <div className="text-muted-foreground">Loading inbox...</div>}

            {(data || linkedReply) && tab === "replies" && (
                replies.length === 0 ? (
                    <AllClear />
                ) : (
                    <div className="grid gap-6 lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)]">
                        <GlassCard className="p-0 overflow-hidden">
                            <ul className="divide-y divide-border">
                                {replies.map((reply) => (
                                    <li key={reply.id}>
                                        <button
                                            type="button"
                                            onClick={() => selectReply(reply)}
                                            className={`flex w-full gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/60 ${selectedId === reply.id ? "bg-muted" : ""}`}
                                        >
                                            <SentimentDot score={reply.sentimentScore} />
                                            <div className="min-w-0 flex-1">
                                                <div className="flex items-baseline justify-between gap-2">
                                                    <span className={`truncate text-sm ${reply.isRead ? "text-foreground" : "font-semibold text-foreground"}`}>
                                                        {displayName(reply)}
                                                    </span>
                                                    <span className="shrink-0 text-[11px] text-muted-foreground">
                                                        {formatDistanceToNow(new Date(reply.createdAt), { addSuffix: true })}
                                                    </span>
                                                </div>
                                                {reply.followUpNeedsDecision && <Badge variant="outline">Needs your decision</Badge>}
                                                {(SOCIAL_LABEL[reply.platform] || reply.company) && (
                                                    <p className="truncate text-xs text-muted-foreground">
                                                        {[SOCIAL_LABEL[reply.platform], reply.company].filter(Boolean).join(" · ")}
                                                    </p>
                                                )}
                                                <p className={`mt-0.5 line-clamp-2 text-xs ${reply.isRead ? "text-muted-foreground" : "text-foreground"}`}>
                                                    {reply.snippet}
                                                </p>
                                            </div>
                                        </button>
                                    </li>
                                ))}
                            </ul>
                            {hasMore && (
                                <div className="border-t border-border p-3 text-center">
                                    <Button variant="ghost" size="sm" onClick={loadMore} disabled={loadingMore}>
                                        {loadingMore ? "Loading..." : "Load older replies"}
                                    </Button>
                                </div>
                            )}
                        </GlassCard>

                        {selected ? (
                            <div key={selected.id} className="space-y-4">
                                {selected.platform === "EMAIL" && <FollowUpPlan replyId={selected.id} enabled={replyFlow?.settings.followUpPlans === true} />}
                                <ThreadPane reply={selected} onChanged={refresh} replySettings={replyFlow?.settings} />
                            </div>
                        ) : (
                            <GlassCard className="flex min-h-[520px] items-center justify-center p-8 text-sm text-muted-foreground">
                                Select a reply to read the conversation and respond.
                            </GlassCard>
                        )}
                    </div>
                )
            )}
        </div>
    );
}
