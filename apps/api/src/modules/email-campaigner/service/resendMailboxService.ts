/**
 * Resend mailbox sending — sibling to googleMailboxService.ts's Gmail-API path.
 * Reuses its mailbox-quota reservation so a team's daily/warmup limits are
 * enforced the same way regardless of which provider a mailbox uses.
 */
import { randomUUID } from "crypto";
import { prisma } from "@/lib/db";
import { Resend } from "resend";
import { decryptCredential } from "@/lib/security/credentialVault";
import { reserveMailboxSend, releaseMailboxSend } from "./googleMailboxService";
import type { EmailAttachment } from "./emailAttachment";
import type { SendPurpose } from "@/modules/overseer/mailboxReputationHold";

export type ResendSendOutcome =
    | { success: true; deliveryProvider: "RESEND"; messageId: string; mailboxId: string }
    // unconfirmedMailboxId: Resend gave no clear answer, so this mailbox may have sent the message.
    | { success: false; error: string; fallbackAllowed: boolean; code?: string; until?: Date | null; unconfirmedMailboxId?: string };

// Resend's own retry guidance (https://resend.com/docs/knowledge-base/what-if-my-email-fails-to-send):
// 429 (rate_limit_exceeded) and 500 (internal_server_error) are transient - retry with
// backoff. Everything else (validation_error, invalid_api_key, invalid_parameter, etc.)
// is a permanent rejection that will fail again identically on retry. sequenceService's
// isRetryableEmailError() pattern-matches this exact wording on the returned error string.
// Matches apps/web's ResendProvider.ts classification exactly (RATE_LIMITED:
// rate_limit_exceeded/daily_quota_exceeded, TRANSIENT: application_error/internal_server_error).
// concurrent_idempotent_requests is only here, because apps/web sends no idempotency key.
const RETRYABLE_RESEND_ERROR_CODES = new Set([
    "rate_limit_exceeded",
    "daily_quota_exceeded",
    "application_error",
    "internal_server_error",
    "concurrent_idempotent_requests",
]);

// Errors after which Resend may still have accepted the message. The SDK returns these, a lost connection
// included ("application_error"), so another sender must not take over.
const AMBIGUOUS_RESEND_ERROR_CODES = new Set([
    "application_error",
    "internal_server_error",
    "invalid_idempotent_request",
    "concurrent_idempotent_requests",
]);

// The wait before asking once more after an unclear answer. Short, because sequence emails are sent one after another.
const REPEAT_AFTER_MS = 2_000;
// A lost request can hang for minutes. After one that did, do not start another.
const REPEAT_WITHIN_MS = 30_000;

function resendErrorToMessage(errorName: string | undefined): string {
    if (errorName && RETRYABLE_RESEND_ERROR_CODES.has(errorName)) {
        return `RESEND_SEND_FAILED: temporary Resend error (${errorName}), try again`;
    }
    return `RESEND_SEND_FAILED${errorName ? `: ${errorName}` : ""}`;
}

export async function sendViaResendMailbox(input: {
    teamId: string;
    mailboxId: string;
    to: string;
    subject: string;
    html: string;
    trackingId: string;
    unsubscribeUrl?: string;
    purpose?: SendPurpose;
    attachments?: EmailAttachment[];
    // Stable across retries of the same logical send (e.g. a sequence step run's
    // id) so a transient failure that retries the same send can't double-send a
    // real email to the recipient - Resend dedupes on this for 24h. See
    // https://resend.com/docs/api-reference/emails/send-email#idempotent-requests
    idempotencyKey?: string;
    beforeProvider?: () => Promise<void>;
}): Promise<ResendSendOutcome> {
    const mailbox = await prisma.connectedMailbox.findFirst({
        where: { id: input.mailboxId, teamId: input.teamId, status: "CONNECTED" },
    });
    if (!mailbox) return { success: false, error: "RESEND_SEND_PRE_DISPATCH_FAILED", fallbackAllowed: true };

    const apiKey = await decryptCredential(mailbox.encryptedAccessToken as any);
    if (!apiKey) return { success: false, error: "RESEND_SEND_PRE_DISPATCH_FAILED", fallbackAllowed: true };

    // Reserve the mailbox's daily send slot atomically, right before the actual provider
    // call — same race-avoidance reason as sendViaGmailMailbox (see OPEN-105). Released
    // below on any failure path.
    const reservation = await reserveMailboxSend(input.teamId, mailbox.id, input.purpose);
    if (!reservation.ok) return { success: false, error: reservation.reason, fallbackAllowed: false,
        ...("code" in reservation && reservation.code ? { code: reservation.code } : {}),
        ...("until" in reservation ? { until: reservation.until } : {}) };

    if (input.beforeProvider) {
        try {
            await input.beforeProvider();
        } catch (error) {
            await releaseMailboxSend(input.teamId, mailbox.id);
            throw error;
        }
    }
    const fromName = mailbox.displayName || mailbox.email;
    const inboundDomain = (mailbox.metadata as any)?.inboundDomain as string | undefined;
    // Reply capture uses the same reply+<trackingId>@<inboundDomain> convention as
    // apps/web's ResendProvider.send(), so the shared /api/webhooks/resend route can
    // resolve replies to this email regardless of which app sent it.
    const replyTo = inboundDomain ? `reply+${input.trackingId}@${inboundDomain}` : undefined;

    const resend = new Resend(apiKey);
    // The caller's key, or one for this send only, so that the request can be repeated below.
    const idempotencyKey = input.idempotencyKey ?? randomUUID();
    // The SDK returns a lost connection as "application_error". A throw means the same: no answer.
    const send = () =>
        resend.emails.send(
            {
                from: `${fromName} <${mailbox.email}>`,
                to: input.to,
                subject: input.subject,
                html: input.html,
                ...(replyTo ? { replyTo } : {}),
                // RFC 8058 one-click unsubscribe: recognized by Gmail/Outlook/Yahoo as a real
                // "unsubscribe" affordance, which materially reduces spam-complaint rates.
                ...(input.unsubscribeUrl
                    ? {
                          headers: {
                              "List-Unsubscribe": `<${input.unsubscribeUrl}>`,
                              "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
                          },
                      }
                    : {}),
                ...(input.attachments?.length
                    ? {
                          attachments: input.attachments.map((a) => ({
                              filename: a.filename,
                              content: a.content,
                              contentType: a.mimeType,
                          })),
                      }
                    : {}),
            },
            { idempotencyKey }
        ).catch(() => ({ data: null, error: { name: "application_error" } }));

    const startedAt = Date.now();
    let { data, error } = await send();
    const unconfirmed = !data?.id && (!error || AMBIGUOUS_RESEND_ERROR_CODES.has(error.name));
    // After an unclear answer Resend may or may not have the message. Repeating the identical request settles it: for a
    // key it knows, Resend returns the first result instead of sending twice. (It refuses a known key with other content.)
    if (unconfirmed && error?.name !== "invalid_idempotent_request" && Date.now() - startedAt < REPEAT_WITHIN_MS) {
        await new Promise((resolve) => setTimeout(resolve, REPEAT_AFTER_MS));
        ({ data, error } = await send());
    }
    if (data?.id) return { success: true, deliveryProvider: "RESEND", messageId: data.id, mailboxId: mailbox.id };

    await releaseMailboxSend(input.teamId, mailbox.id);
    // A refused repeat does not prove that the first request sent nothing, so another sender stays forbidden.
    return {
        success: false,
        error: resendErrorToMessage(error?.name),
        fallbackAllowed: !unconfirmed,
        ...(unconfirmed ? { unconfirmedMailboxId: mailbox.id } : {}),
    };
}
