"use client";

import { useState } from "react";
import { ChevronDown, ChevronRight, Info, Sparkles, UserRound } from "lucide-react";
import { getBrowserApiUrl } from "@/lib/api/browserBase";

// Context for an outreach email waiting for approval: the conversation so far, who the campaign targets (ICP) and how
// this person likes to be written to (Crystal). Collapsed by default so the approvals list stays short, but its bar is
// always shown and asks the reviewer to read it first. Details load only when it is opened.

type Context = {
    lead: { name: string | null; company: string | null; jobTitle: string | null };
    channel: string | null;
    history: { emailsSent: number; opened: number; clicked: number; replies: number; lastTouchAt: string | null };
    lastReply: { at: string; channel: string; text: string; outcome: string | null } | null;
    timeline: { at: string; channel: string; kind: string; text: string }[];
    icp: { name: string; industries: string[]; roles: string[]; size: string | null; markets: string[] } | null;
    personality: { discType: string | null; archetype: string | null; guidance: string | null } | null;
    crystalConfigured: boolean;
    summary: { text: string; at: string } | null;
};

export const CAPSULE_ACTIONS = new Set(["MESSAGE_SEND", "SEND_EMAIL_DRAFT"]);

const OUTCOMES: Record<string, string> = {
    interested: "Interested",
    meeting_booked: "Meeting booked",
    not_now: "Not now",
    not_interested: "Not interested",
    wrong_person: "Wrong person",
};

function ago(iso: string | null) {
    if (!iso) return null;
    const days = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000);
    return days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
}

async function call(path: string, init?: RequestInit) {
    const res = await fetch(getBrowserApiUrl(path), init);
    const data = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, data };
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
    return (
        <div className="space-y-1">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{title}</p>
            {children}
        </div>
    );
}

export function ContextCapsule({ approvalId }: { approvalId: string }) {
    const [open, setOpen] = useState(false);
    const [context, setContext] = useState<Context | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState<"load" | "summary" | "personality" | null>(null);
    const [note, setNote] = useState<string | null>(null);
    const base = `/approvals/${encodeURIComponent(approvalId)}/context`;

    const load = async () => {
        setBusy("load");
        setError(null);
        const res = await call(base);
        if (res.ok) setContext(res.data as Context);
        else setError(res.status === 404 ? "No context is available for this approval." : "The context could not be loaded. Try again.");
        setBusy(null);
    };

    const toggle = () => {
        const next = !open;
        setOpen(next);
        if (next && !context && busy === null) void load();
    };

    const summarise = async () => {
        setBusy("summary");
        setNote(null);
        const res = await call(`${base}/summary`, { method: "POST" });
        if (res.ok && context) setContext({ ...context, summary: res.data as Context["summary"] });
        else setNote((res.data as { error?: string } | null)?.error || "The summary could not be made.");
        setBusy(null);
    };

    const lookUp = async () => {
        setBusy("personality");
        setNote(null);
        const res = await call(`${base}/personality`, { method: "POST" });
        const state = (res.data as { state?: string } | null)?.state;
        if (res.ok && state === "found") {
            setBusy(null);
            return load();
        }
        setNote(
            state === "pending"
                ? "Crystal is still working on this profile. Try again in a minute."
                : state === "not_found"
                  ? "Crystal has no profile for this person."
                  : (res.data as { error?: string } | null)?.error || "The lookup failed."
        );
        setBusy(null);
    };

    return (
        <div className="mt-3 rounded-lg border border-warning/30 bg-warning/5 text-sm" data-testid="context-capsule">
            <button type="button" onClick={toggle} aria-expanded={open} className="flex w-full items-center gap-2 px-3 py-2 text-left">
                {open ? <ChevronDown className="h-4 w-4 shrink-0 text-warning" /> : <ChevronRight className="h-4 w-4 shrink-0 text-warning" />}
                <Info className="h-4 w-4 shrink-0 text-warning" />
                <span className="font-medium text-foreground">Context before you approve</span>
                {!open && <span className="truncate text-xs text-muted-foreground">Read the conversation, the ICP and this person&apos;s personality first.</span>}
            </button>

            {open && (
                <div className="space-y-3 border-t border-warning/20 px-3 py-3">
                    {busy === "load" && <p className="text-xs text-muted-foreground">Loading context…</p>}
                    {error && <p className="text-xs text-destructive">{error}</p>}
                    {context && (
                        <>
                            <Section title="Conversation so far">
                                <p className="text-xs text-foreground">
                                    {[
                                        `${context.history.emailsSent} email${context.history.emailsSent === 1 ? "" : "s"} sent`,
                                        `${context.history.opened} opened`,
                                        `${context.history.clicked} clicked`,
                                        `${context.history.replies} repl${context.history.replies === 1 ? "y" : "ies"}`,
                                        context.history.lastTouchAt ? `last contact ${ago(context.history.lastTouchAt)}` : "no contact yet",
                                    ].join(" · ")}
                                </p>
                                {context.lastReply ? (
                                    <blockquote className="border-l-2 border-primary/40 pl-2 text-xs text-foreground">
                                        &ldquo;{context.lastReply.text}&rdquo;
                                        <span className="block text-muted-foreground">
                                            Last reply, {ago(context.lastReply.at)}
                                            {context.lastReply.outcome ? ` · marked ${OUTCOMES[context.lastReply.outcome] ?? context.lastReply.outcome}` : ""}
                                        </span>
                                    </blockquote>
                                ) : (
                                    <p className="text-xs text-muted-foreground">They have not replied yet.</p>
                                )}
                                {context.timeline.length > 0 && (
                                    <ul className="space-y-0.5">
                                        {context.timeline.map((item, i) => (
                                            <li key={i} className="truncate text-[11px] text-muted-foreground">
                                                {new Date(item.at).toLocaleDateString()} · {item.kind === "inbound" || item.kind === "received" ? "They" : "We"} ({item.channel.toLowerCase()}): {item.text}
                                            </li>
                                        ))}
                                    </ul>
                                )}
                            </Section>

                            <Section title="AI summary">
                                {context.summary ? (
                                    <p className="whitespace-pre-wrap text-xs text-foreground">{context.summary.text}</p>
                                ) : (
                                    <button
                                        type="button"
                                        data-write onClick={() => void summarise()}
                                        disabled={busy !== null}
                                        className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs text-primary hover:bg-accent disabled:opacity-50"
                                    >
                                        <Sparkles className="h-3 w-3" />
                                        {busy === "summary" ? "Summarising…" : "Summarise with AI (uses credits)"}
                                    </button>
                                )}
                            </Section>

                            <Section title="Who the campaign targets">
                                {context.icp ? (
                                    <p className="text-xs text-foreground">
                                        <span className="font-medium">{context.icp.name}</span>
                                        {[
                                            context.icp.industries.length ? `Industries: ${context.icp.industries.join(", ")}` : "",
                                            context.icp.roles.length ? `Roles: ${context.icp.roles.join(", ")}` : "",
                                            context.icp.size ? `Size: ${context.icp.size}` : "",
                                            context.icp.markets.length ? `Markets: ${context.icp.markets.join(", ")}` : "",
                                        ]
                                            .filter(Boolean)
                                            .map((line) => ` · ${line}`)
                                            .join("")}
                                    </p>
                                ) : (
                                    <p className="text-xs text-muted-foreground">This campaign has no saved ICP.</p>
                                )}
                                {(context.lead.name || context.lead.jobTitle || context.lead.company) && (
                                    <p className="text-xs text-muted-foreground">
                                        This person: {[context.lead.name, context.lead.jobTitle, context.lead.company].filter(Boolean).join(", ")}
                                    </p>
                                )}
                            </Section>

                            <Section title="Personality (Crystal)">
                                {context.personality ? (
                                    <div className="space-y-1 text-xs text-foreground">
                                        <p className="flex items-center gap-1 font-medium">
                                            <UserRound className="h-3 w-3" />
                                            {[context.personality.archetype, context.personality.discType ? `DISC ${context.personality.discType}` : null].filter(Boolean).join(" · ") ||
                                                "Profile found"}
                                        </p>
                                        {context.personality.guidance && <p className="text-muted-foreground">{context.personality.guidance}</p>}
                                    </div>
                                ) : context.crystalConfigured ? (
                                    <button
                                        type="button"
                                        data-write onClick={() => void lookUp()}
                                        disabled={busy !== null}
                                        className="rounded-md border border-border px-2 py-1 text-xs text-primary hover:bg-accent disabled:opacity-50"
                                    >
                                        {busy === "personality" ? "Looking up…" : "Look up personality (uses a Crystal credit)"}
                                    </button>
                                ) : (
                                    <p className="text-xs text-muted-foreground">
                                        No personality profile. <a href="/settings/crystal-knows" className="text-primary underline">Connect Crystal</a> to look one up.
                                    </p>
                                )}
                            </Section>
                            {note && <p className="text-xs text-warning">{note}</p>}
                        </>
                    )}
                </div>
            )}
        </div>
    );
}
