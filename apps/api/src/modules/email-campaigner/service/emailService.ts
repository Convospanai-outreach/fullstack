/**
 * Campaign email sending.
 *
 * Prefers connected Google Workspace mailboxes, then falls back to the legacy
 * encrypted team SMTP config so existing setups keep working.
 */
import { prisma } from "@/lib/db";
import { recordSendAfterDelete } from "../../../../../../packages/db/leadDeletion";
import { sendViaSMTP } from "@/lib/email/smtpClient";
import { mailboxReputationGuardEnabled, mailboxSendingHold } from "@/modules/overseer/mailboxReputationHold";
import { ensureLegacySmtpMailbox, getSmtpConfig, sendViaSmtpMailbox, type SmtpMailboxSendOutcome } from "./smtpConfigService";
import {
    isSuppressed,
    mailboxQuotaWaitReason,
    selectMailboxForSend,
    sendViaGmailMailbox,
    signTrackedUrl,
    type GmailSendOutcome,
} from "./googleMailboxService";
import { sendViaResendMailbox, type ResendSendOutcome } from "./resendMailboxService";
import { warmupHoldForMailbox } from "@/modules/instantly-warmup/service";
import { checkSendGate } from "@/modules/governance/lawfulBasis";
import type { EmailAttachment } from "./emailAttachment";
import { isMailboxQuotaWait, quotaWaitEnd } from "./refusedSend";
import { firstTouchNoticeEnabled, needsFirstTouchNotice, resolveFirstTouchNotice, type FirstTouchNotice } from "@/modules/governance/firstTouchNotice";
import { missingRequiredPostalAddress } from "@/modules/governance/postalAddressGate";
import * as crypto from "crypto";
import { accountReplyHoldUntil } from "@/lib/accountReplyCooldown";

export type EmailSendResult = {
    success: boolean;
    providerId?: string;
    deliveryProvider?: "GMAIL_API" | "SMTP" | "RESEND";
    error?: string;
    retryAt?: Date;
    // Set when the hold is a domain still warming up (see instantly-warmup), so an approved message is handed back, not deferred.
    warmupHold?: boolean;
    // Set only on a refusal raised before any provider was called, so nothing can have been delivered.
    preDispatch?: boolean;
    // Resend gave no clear answer, so this mailbox may have sent the message. Only the identical request from the
    // same mailbox may follow, and only while Resend knows its key (24 hours).
    unconfirmedMailboxId?: string;
};

// Every send needs a signed-off closing line - a team's own custom text if they've
// set one (Settings > Branding), otherwise this. Never omitted, so the footer is
// never just the bare compliance boilerplate below it with no human voice at all.
export const DEFAULT_EMAIL_FOOTER_TEXT = "Thanks for your time.";

export function resolveEmailFooterText(branding: unknown): string {
    if (branding && typeof branding === "object") {
        const value = (branding as Record<string, unknown>)["emailFooterText"];
        if (typeof value === "string" && value.trim()) return value.trim();
    }
    return DEFAULT_EMAIL_FOOTER_TEXT;
}

function escapeHtml(value: string): string {
    return value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

class EmailService {
    private addTrackingLinks(body: string, trackingId: string, publicBaseUrl: string | undefined, unsubscribeUrl: string | undefined, mailingAddress?: string | null, footerText?: string, firstTouch?: { teamName: string; notice: FirstTouchNotice }) {
        // First-touch notice (DPDP): who is writing, why, how to stop, whom to ask. HTML-escaped: it is team-authored text.
        const firstTouchBlock = firstTouch
            ? `<p style="font-size:13px;line-height:1.5;color:#0f172a;margin:0 0 10px 0">${escapeHtml(`This message is from ${firstTouch.teamName}. ${firstTouch.notice.text}`)} To stop receiving messages from us, reply "unsubscribe". Questions about your personal data: <a href="mailto:${escapeHtml(firstTouch.notice.privacyContactEmail)}">${escapeHtml(firstTouch.notice.privacyContactEmail)}</a>.</p>`
            : "";
        // CAN-SPAM requires a physical postal address in every marketing email; omitted when the team hasn't set one.
        const addressLine = mailingAddress
            ? `<p style="font-size:12px;color:#64748b">${escapeHtml(mailingAddress)}</p>`
            : "";
        // Mandatory, prominent anti-spam footer on every send (unconditional — must NOT depend on
        // publicBaseUrl/tracking being configured): steers recipients to unsubscribe or forward
        // rather than hitting "report spam", which is what actually hurts sender reputation.
        const unsubscribeInstruction = unsubscribeUrl
            ? `instead click <a href="${unsubscribeUrl}" style="color:#0f172a;text-decoration:underline">UNSUBSCRIBE</a>, or just reply with a one-line email saying "unsubscribe", and we will ensure you never receive another email from us.`
            : `instead just reply with a one-line email saying "UNSUBSCRIBE" and we will ensure you never receive another email from us.`;
        // The team-editable line (Settings > Branding) — resolveEmailFooterText() guarantees a
        // non-blank value even for teams who never touched the setting. HTML-escaped since it's
        // free-form team-authored text, same treatment as mailingAddress above.
        const customFooterLine = `<p style="font-size:13px;line-height:1.5;color:#0f172a;margin:0 0 10px 0">${escapeHtml(footerText || DEFAULT_EMAIL_FOOTER_TEXT)}</p>`;
        const antiSpamFooter = `
                <table role="presentation" width="100%" style="margin-top:20px;border-top:2px solid #1e293b">
                    <tr><td style="padding-top:14px">
                        ${firstTouchBlock}
                        ${customFooterLine}
                        <p style="font-size:13px;line-height:1.5;color:#0f172a;font-weight:700;margin:0 0 8px 0">
                            If you don't want to receive emails from us, please do NOT mark this as SPAM &mdash;
                            ${unsubscribeInstruction}
                        </p>
                        <p style="font-size:13px;line-height:1.5;color:#0f172a;font-weight:700;margin:0">
                            If this isn't relevant to you, please forward it to the right person at your company instead of deleting it or marking it as spam.
                            We promise we will never spam you.
                        </p>
                    </td></tr>
                </table>`;

        if (!publicBaseUrl) {
            return `${body}
                ${antiSpamFooter}
                ${addressLine}`;
        }

        const baseUrl = publicBaseUrl.replace(/\/$/, "");
        const tracked = body.replace(/href=(["'])(https?:\/\/[^"']+)\1/gi, (_match, quote, href) => {
            const sig = signTrackedUrl(trackingId, href);
            const trackedHref = `${baseUrl}/api/proxy/email/track/click/${trackingId}?url=${encodeURIComponent(href)}&sig=${encodeURIComponent(sig)}`;
            return `href=${quote}${trackedHref}${quote}`;
        });
        return `${tracked}
                <img src="${baseUrl}/api/proxy/email/track/open/${trackingId}" width="1" height="1" alt="" style="display:none" />
                <p style="font-size:12px;color:#64748b"><a href="${unsubscribeUrl}">Unsubscribe</a></p>
                ${antiSpamFooter}
                ${addressLine}`;
    }

    private async persistDeliveredEmail(input: {
        to: string;
        metadata?: {
            teamId?: string;
            leadId?: string;
            campaignId?: string;
            variantId?: string;
            idempotencyKey?: string;
            copyProvenance?: unknown;
        };
        subject: string;
        body: string;
        trackingId: string;
        deliveryProvider: "GMAIL_API" | "SMTP" | "RESEND";
        mailboxId?: string;
        providerId?: string;
        threadId?: string;
    }) {
        if (!input.metadata?.leadId || !input.metadata.campaignId) return;

        const { leadId, teamId } = input.metadata;
        const delivered = {
            campaignId: input.metadata.campaignId,
            status: "sent",
            trackingId: input.trackingId,
            deliveryProvider: input.deliveryProvider,
            mailboxId: input.mailboxId ?? null,
            ...(input.metadata.variantId ? { variantId: input.metadata.variantId } : {}),
            ...(input.metadata.idempotencyKey ? { idempotencyKey: input.metadata.idempotencyKey } : {}),
            ...(input.metadata.copyProvenance ? { copyProvenance: input.metadata.copyProvenance } : {}),
            ...(input.providerId ? { providerId: input.providerId } : {}),
            ...(input.deliveryProvider === "GMAIL_API" && input.threadId ? { threadId: input.threadId } : {}),
        };
        try {
            await prisma.email.create({ data: { ...delivered, leadId, subject: input.subject, body: input.body } as any });
        } catch (error) {
            // P2003 with the lead gone: it was deleted while the provider had the message.
            if ((error as { code?: string })?.code !== "P2003" || !teamId
                || await prisma.lead.findUnique({ where: { id: leadId }, select: { id: true } })) throw error;
            await recordSendAfterDelete(prisma, teamId, input.to, delivered as any);
        }
    }

    private async sendViaSmtpAndPersist(input: {
        teamId?: string;
        to: string;
        subject: string;
        body: string;
        trackingId: string;
        headers?: Record<string, string>;
        metadata?: {
            leadId?: string;
            campaignId?: string;
            variantId?: string;
            idempotencyKey?: string;
            copyProvenance?: unknown;
        };
        attachments?: EmailAttachment[];
    }): Promise<EmailSendResult> {
        if (!input.teamId) return { success: false, error: "SMTP_CONFIG_UNAVAILABLE" };
        // Guard off: the pre-guard path. The team's SMTP config is used as it is, with no converted
        // mailbox, no 50/day limit and no minimum delay. Only the unsubscribe headers are added.
        let mailbox: Awaited<ReturnType<typeof ensureLegacySmtpMailbox>> = null;
        let config: Awaited<ReturnType<typeof getSmtpConfig>>;
        try {
            if (mailboxReputationGuardEnabled()) {
                mailbox = await ensureLegacySmtpMailbox(input.teamId);
                config = mailbox?.config ?? null;
            } else {
                config = await getSmtpConfig(input.teamId);
            }
        } catch {
            console.error("[EmailService] SMTP_CONFIG_UNAVAILABLE.");
            return { success: false, error: "SMTP_CONFIG_UNAVAILABLE" };
        }
        if (!config) return { success: false, error: "SMTP_CONFIG_UNAVAILABLE" };
        if (mailbox) {
            const hold = mailboxSendingHold(mailbox.metadata);
            if (hold) return { success: false, error: hold };
            if (mailbox.status !== "CONNECTED") return { success: false, error: "SMTP_MAILBOX_DISCONNECTED" };
            const { reserveMailboxSend } = await import("./googleMailboxService");
            const slot = await reserveMailboxSend(input.teamId, mailbox.id);
            if (!slot.ok) return { success: false, error: slot.reason, preDispatch: true };
        }
        const result = await sendViaSMTP(config, {
            to: input.to,
            subject: input.subject,
            html: input.body,
            ...(input.headers ? { headers: input.headers } : {}),
            ...(input.attachments?.length ? { attachments: input.attachments } : {}),
        });
        if (!result.success) {
            if (mailbox) {
                const { releaseMailboxSend } = await import("./googleMailboxService");
                await releaseMailboxSend(input.teamId, mailbox.id);
            }
            return { success: false, error: "SMTP_SEND_FAILED" };
        }

        await this.persistDeliveredEmail({
            to: input.to,
            metadata: input.metadata,
            subject: input.subject,
            body: input.body,
            trackingId: input.trackingId,
            deliveryProvider: "SMTP",
            ...(mailbox ? { mailboxId: mailbox.id } : {}),
            providerId: result.messageId,
        });
        return {
            success: true,
            ...(result.messageId ? { providerId: result.messageId } : {}),
            deliveryProvider: "SMTP",
        };
    }

    async sendEmail(
        to: string,
        subject: string,
        body: string,
        metadata?: {
            leadId?: string;
            campaignId?: string;
            teamId?: string;
            userId?: string;
            fromName?: string;
            fromEmail?: string;
            variantId?: string;
            mailboxId?: string;
            // Stable across retries of the same logical send (see resendMailboxService.ts).
            idempotencyKey?: string;
            // For a caller that retries with the same idempotencyKey. The links carry this id, and Resend refuses a
            // key it knows when the content differs.
            trackingId?: string;
            // Resend may have sent this one already (an earlier try got no clear answer), so no other sender may.
            resendOnly?: boolean;
            // Which prompt versions wrote an AI-drafted email (see copyProvenance.ts); omitted for copy a person wrote.
            copyProvenance?: unknown;
            transactional?: boolean;
        }
    ): Promise<EmailSendResult> {
        const teamId = metadata?.teamId;
        if (teamId && await isSuppressed(teamId, to)) {
            return { success: false, error: "RECIPIENT_SUPPRESSED" };
        }
        let leadSource: string | null = null;
        let leadDomain: string | null | undefined;
        if (metadata?.leadId) {
            const lead = await prisma.lead.findUnique({
                where: { id: metadata.leadId },
                select: { status: true, teamId: true, source: true, domain: true },
            });
            leadSource = lead?.source ?? null;
            leadDomain = lead?.domain;
            if (teamId && lead && lead.teamId !== teamId) {
                return { success: false, error: "LEAD_TEAM_MISMATCH" };
            }
            const pausedStatuses = new Set(["replied", "stopped", "bounced", "unsubscribed", "opt_out", "dnc", "do_not_contact"]);
            if (lead?.status && pausedStatuses.has(lead.status.toLowerCase())) {
                return { success: false, error: "LEAD_SEQUENCE_PAUSED" };
            }
            // DPDP send gate (team setting, off by default): needs consent or a proven public source.
            if (teamId) {
                const gate = await checkSendGate({ leadId: metadata.leadId, teamId, channel: "EMAIL" });
                if (!gate.allowed) return { success: false, error: gate.reason };
            }
        }
        if (metadata?.campaignId && teamId) {
            const campaign = await prisma.campaign.findUnique({
                where: { id: metadata.campaignId },
                select: { teamId: true },
            });
            if (campaign && campaign.teamId !== teamId) {
                return { success: false, error: "CAMPAIGN_TEAM_MISMATCH" };
            }
        }

        const trackingId = metadata?.trackingId ?? crypto.randomUUID();
        const publicBaseUrl = process.env["NEXT_PUBLIC_APP_URL"] || process.env["WEB_BASE_URL"] || process.env["NEXTAUTH_URL"] || (process.env.NODE_ENV === "production" ? "https://craftmyfunnel.live" : undefined);
        const teamComms = teamId
            ? await prisma.team.findUnique({ where: { id: teamId }, select: { name: true, mailingAddress: true, branding: true, sendSafety: true } })
            : null;
        const teamHold = mailboxSendingHold(null, teamComms?.sendSafety);
        if (teamHold) return { success: false, error: teamHold, preDispatch: true };
        if (!metadata?.transactional && missingRequiredPostalAddress(teamComms)) return { success: false, error: "POSTAL_ADDRESS_NOT_SET", preDispatch: true };
        if (teamId && metadata?.leadId && metadata.campaignId) {
            const retryAt = await accountReplyHoldUntil({ teamId, leadId: metadata.leadId, domain: leadDomain, settings: teamComms?.sendSafety });
            if (retryAt) return { success: false, error: "ACCOUNT_REPLY_COOLDOWN", retryAt, preDispatch: true };
        }
        const mailingAddress = teamComms?.mailingAddress;
        const footerText = resolveEmailFooterText(teamComms?.branding);

        // DPDP first-touch notice: only for leads without form consent, only on the first email, only with the team flag on.
        let firstTouch: { teamName: string; notice: FirstTouchNotice } | undefined;
        if (metadata?.leadId && firstTouchNoticeEnabled(teamComms?.sendSafety) && needsFirstTouchNotice(leadSource)) {
            const alreadyEmailed = (await prisma.email.count({ where: { leadId: metadata.leadId, status: "sent" } })) > 0;
            if (!alreadyEmailed) {
                const notice = resolveFirstTouchNotice(teamComms?.branding);
                if (!notice) return { success: false, error: "FIRST_TOUCH_NOTICE_NOT_SET" };
                firstTouch = { teamName: teamComms?.name || "the sender", notice };
            }
        }
        const unsubscribeUrl = publicBaseUrl && !metadata?.transactional
            ? `${publicBaseUrl.replace(/\/$/, "")}/api/email/unsubscribe/${trackingId}`
            : undefined;
        if (unsubscribeUrl && teamId && (!metadata?.leadId || !metadata.campaignId)) {
            const { registerStandaloneUnsubscribe } = await import("./trackingService");
            await registerStandaloneUnsubscribe({ teamId, token: trackingId, recipient: to, ...(metadata?.leadId ? { leadId: metadata.leadId } : {}) });
        }
        const trackedBody = metadata?.transactional ? body : this.addTrackingLinks(body, trackingId, publicBaseUrl, unsubscribeUrl, mailingAddress, footerText, firstTouch);
        const unsubscribeHeaders = unsubscribeUrl ? {
            "List-Unsubscribe": "<" + unsubscribeUrl + ">",
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        } : undefined;
        const attachments: EmailAttachment[] = metadata?.campaignId
            ? await prisma.campaignAttachment.findMany({
                  where: { campaignId: metadata.campaignId },
                  select: { filename: true, mimeType: true, content: true },
              })
            : [];

        let gmailOutcome: GmailSendOutcome | undefined;
        let resendOutcome: ResendSendOutcome | undefined;
        let smtpMailboxOutcome: SmtpMailboxSendOutcome | undefined;
        let noMailboxSelected = false;

        if (teamId) {
            try {
                // A drip-sequence run assigns a specific sender mailbox up front (from the
                // sequence's configured senderMailboxIds) and already re-validated it can
                // send right before calling in — honor that exact mailbox instead of letting
                // selectMailboxForSend re-pick across every connected mailbox on the team,
                // which would silently ignore the sender the operator chose (including Resend).
                const mailbox = metadata?.mailboxId
                    ? await prisma.connectedMailbox.findFirst({
                          // Connecting the same address with another provider keeps the mailbox id.
                          where: { id: metadata.mailboxId, teamId, status: "CONNECTED", ...(metadata.resendOnly ? { provider: "RESEND" } : {}) },
                      })
                    : await selectMailboxForSend(teamId, metadata?.userId);
                noMailboxSelected = !mailbox;
                const purpose = metadata?.transactional ? "transactional" as const : "outreach" as const;
                const hold = mailboxSendingHold(mailbox?.metadata, teamComms?.sendSafety, purpose);
                if (hold) return { success: false, error: hold, preDispatch: true };
                if (mailbox?.provider === "RESEND") {
                    // A campaign send waits until the domain's Instantly warm-up is old and healthy enough
                    // (flag INSTANTLY_WARMUP_ENABLED). Held like a reputation hold: the run retries later.
                    const warmupHold = purpose === "outreach" ? await warmupHoldForMailbox(teamId, mailbox.email) : null;
                    if (warmupHold) return { success: false, error: "MAILBOX_REPUTATION_HOLD", warmupHold: true, preDispatch: true };
                    resendOutcome = await sendViaResendMailbox({
                        teamId,
                        mailboxId: mailbox.id,
                        to,
                        subject,
                        html: trackedBody,
                        purpose,
                        trackingId,
                        unsubscribeUrl,
                        attachments,
                        idempotencyKey: metadata?.idempotencyKey,
                    });
                } else if (mailbox?.provider === "SMTP") {
                    smtpMailboxOutcome = await sendViaSmtpMailbox({
                        teamId,
                        mailboxId: mailbox.id,
                        to,
                        subject,
                        html: trackedBody,
                        purpose,
                        ...(unsubscribeHeaders ? { headers: unsubscribeHeaders } : {}),
                        attachments,
                    });
                } else if (mailbox) {
                    gmailOutcome = await sendViaGmailMailbox({
                        teamId,
                        mailboxId: mailbox.id,
                        to,
                        subject,
                        html: trackedBody,
                        purpose,
                        unsubscribeUrl,
                        attachments,
                    });
                }
            } catch {
                gmailOutcome = {
                    success: false,
                    error: "GMAIL_SEND_PRE_DISPATCH_FAILED",
                    outcome: "PRE_DISPATCH_NO_SEND",
                    fallbackAllowed: true,
                };
            }
        }

        if (resendOutcome?.success) {
            await this.persistDeliveredEmail({
                to,
                metadata,
                subject,
                body: trackedBody,
                trackingId,
                deliveryProvider: "RESEND",
                mailboxId: resendOutcome.mailboxId,
                providerId: resendOutcome.messageId,
            });
            return {
                success: true,
                providerId: resendOutcome.messageId,
                deliveryProvider: "RESEND",
            };
        }

        if (resendOutcome && !resendOutcome.fallbackAllowed) {
            // A throttle or daily-limit refusal comes from the slot reservation, before the provider is called.
            const reserved = !resendOutcome.success && (resendOutcome.code === "THROTTLED" || resendOutcome.code === "DAILY_LIMIT");
            return {
                success: false,
                error: resendOutcome.error,
                ...(reserved ? { preDispatch: true } : {}),
                ...(resendOutcome.unconfirmedMailboxId ? { unconfirmedMailboxId: resendOutcome.unconfirmedMailboxId } : {}),
            };
        }

        if (gmailOutcome?.success) {
            await this.persistDeliveredEmail({
                to,
                metadata,
                subject,
                body: trackedBody,
                trackingId,
                deliveryProvider: "GMAIL_API",
                mailboxId: gmailOutcome.mailboxId,
                providerId: gmailOutcome.messageId,
                threadId: gmailOutcome.threadId,
            });
            return {
                success: true,
                providerId: gmailOutcome.messageId,
                deliveryProvider: "GMAIL_API",
            };
        }

        if (gmailOutcome && !gmailOutcome.fallbackAllowed) {
            return { success: false, error: gmailOutcome.error, ...(gmailOutcome.outcome === "PRE_DISPATCH_NO_SEND" ? { preDispatch: true } : {}) };
        }

        if (smtpMailboxOutcome?.success) {
            await this.persistDeliveredEmail({
                to,
                metadata,
                subject,
                body: trackedBody,
                trackingId,
                deliveryProvider: "SMTP",
                mailboxId: smtpMailboxOutcome.mailboxId,
                providerId: smtpMailboxOutcome.messageId,
            });
            return {
                success: true,
                ...(smtpMailboxOutcome.messageId ? { providerId: smtpMailboxOutcome.messageId } : {}),
                deliveryProvider: "SMTP",
            };
        }

        if (smtpMailboxOutcome && !smtpMailboxOutcome.fallbackAllowed) {
            return { success: false, error: smtpMailboxOutcome.error, ...(smtpMailboxOutcome.preDispatch ? { preDispatch: true } : {}) };
        }

        if (metadata?.resendOnly) return { success: false, error: resendOutcome?.error ?? "Mailbox is not connected." };

        const legacy = await this.sendViaSmtpAndPersist({
            teamId,
            to,
            subject,
            body: trackedBody,
            trackingId,
            headers: unsubscribeHeaders,
            metadata,
            attachments,
        });
        // This fallback dispatched nothing. If a mailbox is only waiting for its quota, report the soonest wait
        // so the send is retried. With no mailbox selected, every connected mailbox counts.
        if (!legacy.success && legacy.error !== "SMTP_SEND_FAILED" && teamId) {
            const gmailWait = gmailOutcome && isMailboxQuotaWait(gmailOutcome.error) ? gmailOutcome.error : null;
            let wait: string | null = null;
            if (noMailboxSelected) {
                wait = await mailboxQuotaWaitReason(teamId).catch(() => null);
            } else if (gmailWait) {
                const legacyIsSooner = isMailboxQuotaWait(legacy.error) && quotaWaitEnd(legacy.error!) < quotaWaitEnd(gmailWait);
                wait = legacyIsSooner ? legacy.error! : gmailWait;
            }
            if (wait) return { success: false, error: wait, preDispatch: true };
        }
        // Gmail and Resend allow this fallback only when the message never left or was rejected. A failed SMTP
        // dispatch may still have delivered, so then this path's refusal does not prove nothing went out.
        if (!legacy.success && legacy.preDispatch && smtpMailboxOutcome?.error === "SMTP_MAILBOX_SEND_FAILED") {
            return { success: false, error: legacy.error };
        }
        return legacy;
    }
}

export const emailService = new EmailService();
