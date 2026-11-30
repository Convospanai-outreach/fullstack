export type JourneyStage = "find" | "engage" | "respond" | "convert";

export interface JourneyCounts {
    leads: number;
    newLeads: number;
    reached: number;
    engaged: number;
    meetings: number;
    hot: number;
    sentLast7Days: number;
    connectedMailboxes: number;
}

/** The "needs you" items (same data as Home and the daily digest), by type. */
export interface NeedsYouItem {
    type: string;
    count: number;
    href: string;
}

export interface JourneyNext {
    /** Funnel step this action belongs to; highlighted in the bar. Null when nothing is waiting. */
    stage: JourneyStage | null;
    text: string;
    action?: { label: string; href: string };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// What keeps the funnel moving, most urgent first. The first rule that applies wins.
// `needs` is null when the needs-you call failed; those rules are then skipped.
export function journeyNext(counts: JourneyCounts, needs: NeedsYouItem[] | null): JourneyNext {
    const need = (type: string) => needs?.find((item) => item.type === type && item.count > 0);

    const mailboxIssues = need("mailbox_issues");
    if (mailboxIssues) {
        return {
            stage: "engage",
            text: `${plural(mailboxIssues.count, "mailbox has", "mailboxes have")} stopped sending.`,
            action: { label: "Reconnect", href: mailboxIssues.href },
        };
    }
    if (counts.leads === 0) {
        return { stage: "find", text: "Your funnel is empty. Start with the people you want to reach.", action: { label: "Add leads", href: "/leads/import" } };
    }
    const replies = need("unread_replies");
    if (replies) {
        return { stage: "respond", text: `${plural(replies.count, "reply is", "replies are")} waiting for an answer.`, action: { label: "Open Inbox", href: replies.href } };
    }
    const approvals = need("approvals");
    if (approvals) {
        return { stage: "respond", text: `${plural(approvals.count, "draft is", "drafts are")} waiting for your approval.`, action: { label: "Review drafts", href: approvals.href } };
    }
    const approvedNotSent = need("approved_not_sent");
    if (approvedNotSent) {
        return {
            stage: "engage",
            text: `${plural(approvedNotSent.count, "approved message hasn't", "approved messages haven't")} gone out yet.`,
            action: { label: "Check sends", href: approvedNotSent.href },
        };
    }
    // After replies and approvals: a team working only LinkedIn or WhatsApp still gets those nudges.
    if (counts.connectedMailboxes === 0) {
        return { stage: "engage", text: "Connect a mailbox so outreach can go out.", action: { label: "Connect mailbox", href: "/settings/mailboxes" } };
    }
    if (counts.sentLast7Days === 0) {
        return { stage: "engage", text: "Nothing went out in the last 7 days.", action: { label: "Start a sequence", href: "/campaigns" } };
    }
    if (counts.hot > 0) {
        return { stage: "convert", text: `${plural(counts.hot, "hot lead has", "hot leads have")} no meeting yet.`, action: { label: "Book meetings", href: "/pipeline" } };
    }
    if (counts.reached >= counts.leads * 0.8) {
        return { stage: "find", text: "Most of your leads have been reached. Add more to keep the funnel full.", action: { label: "Add leads", href: "/leads/import" } };
    }
    // Only claim nothing is waiting when the needs-you list actually loaded.
    if (needs === null) return { stage: null, text: "Your funnel is moving." };
    return { stage: null, text: "Your funnel is moving. Nothing is waiting on you." };
}
