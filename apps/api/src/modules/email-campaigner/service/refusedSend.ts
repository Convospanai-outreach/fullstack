/**
 * What a job should do when emailService refuses a send (`success: false`). Nothing was sent in any of
 * these cases, so the caller must not record the lead as contacted.
 */
export type RefusedSendPlan = { kind: "wait"; until: Date } | { kind: "skip" } | { kind: "retry" };

const HALF_HOUR = 30 * 60_000;
// Cleared by time or by a person (reconnect, add settings): wait without using up the job's attempts.
const WAIT_REASONS = new Set([
    "Mailbox is not connected.", "SMTP_MAILBOX_DISCONNECTED", "SMTP_CONFIG_UNAVAILABLE", "FIRST_TOUCH_NOTICE_NOT_SET",
    "GROWTH_CAP", "MAILBOX_REPUTATION_HOLD", "TEAM_SENDING_HOLD", "POSTAL_ADDRESS_NOT_SET",
]);
// This recipient must not be emailed, so trying again would not help.
const SKIP_REASONS = new Set(["RECIPIENT_SUPPRESSED", "LEAD_SEQUENCE_PAUSED"]);

export function planRefusedSend(error = "", retryAt?: Date, now = new Date()): RefusedSendPlan {
    // The jitter stops a queued batch from all waking in the same instant.
    const after = (at: Date) => ({ kind: "wait" as const, until: new Date(at.getTime() + Math.floor(Math.random() * 60_000)) });

    if (retryAt) return after(retryAt);
    const throttledUntil = /^Mailbox throttle active until (.+)\.$/.exec(error)?.[1];
    if (throttledUntil && !Number.isNaN(Date.parse(throttledUntil))) return after(new Date(throttledUntil));
    if (error.startsWith("Daily send limit reached")) {
        // The mailbox counter resets at local midnight.
        const tomorrow = new Date(now);
        tomorrow.setHours(24, 0, 0, 0);
        return after(tomorrow);
    }
    if (WAIT_REASONS.has(error)) return after(new Date(now.getTime() + HALF_HOUR));
    if (SKIP_REASONS.has(error)) return { kind: "skip" };
    return { kind: "retry" };
}
