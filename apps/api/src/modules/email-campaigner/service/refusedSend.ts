/**
 * What a job should do when emailService refuses a send (`success: false`). Nothing was sent in any of
 * these cases, so the caller must not record the lead as contacted.
 *
 * There is no automatic retry on purpose. A timeout or SMTP failure can follow a message the provider
 * already accepted, and Gmail and SMTP have no idempotency key, so anything not known to be safe to
 * send later goes to a person.
 */
export type RefusedSendPlan = { kind: "wait"; until: Date } | { kind: "skip" } | { kind: "review" };

const HALF_HOUR = 30 * 60_000;
// Refused before dispatch and cleared by time or by settings: wait without using up the job's attempts.
const WAIT_REASONS = new Set([
    "Mailbox is not connected.", "SMTP_MAILBOX_DISCONNECTED", "SMTP_CONFIG_UNAVAILABLE", "FIRST_TOUCH_NOTICE_NOT_SET",
    "MAILBOX_REPUTATION_HOLD", "TEAM_SENDING_HOLD", "POSTAL_ADDRESS_NOT_SET",
]);
// This recipient must not be emailed, so trying again would not help.
const SKIP_REASONS = new Set(["RECIPIENT_SUPPRESSED", "LEAD_SEQUENCE_PAUSED"]);

/** A mailbox throttle or daily limit: it clears by itself, so an approved message can be queued for then. */
export function isMailboxQuotaWait(error = ""): boolean {
    return /^Mailbox throttle active until .+\.$/.test(error) || error === "GROWTH_CAP" || error.startsWith("Daily send limit reached");
}

/** When a quota wait ends, for comparing two of them. A daily limit sorts after any throttle. */
export function quotaWaitEnd(error: string): number {
    return Date.parse(/^Mailbox throttle active until (.+)\.$/.exec(error)?.[1] ?? "") || Number.MAX_SAFE_INTEGER;
}

export function planRefusedSend(error = "", retryAt?: Date, now = new Date()): RefusedSendPlan {
    // The jitter stops a queued batch from all waking in the same instant.
    const after = (at: Date) => ({ kind: "wait" as const, until: new Date(at.getTime() + Math.floor(Math.random() * 60_000)) });

    if (retryAt) return after(retryAt);
    const throttledUntil = /^Mailbox throttle active until (.+)\.$/.exec(error)?.[1];
    if (throttledUntil && !Number.isNaN(Date.parse(throttledUntil))) return after(new Date(throttledUntil));
    if (error === "GROWTH_CAP" || error.startsWith("Daily send limit reached")) {
        // Both are the mailbox's daily count, which resets at local midnight.
        const tomorrow = new Date(now);
        tomorrow.setHours(24, 0, 0, 0);
        return after(tomorrow);
    }
    if (WAIT_REASONS.has(error)) return after(new Date(now.getTime() + HALF_HOUR));
    if (SKIP_REASONS.has(error)) return { kind: "skip" };
    return { kind: "review" };
}
