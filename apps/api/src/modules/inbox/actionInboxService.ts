import crypto from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { APIError } from "@/lib/apiResponse";
import { localDayRange } from "./localDay";
import { REPLY_WINDOW_MS, sendSocialReply } from "@/modules/creator-funnel/socialInbox";
import { DO_NOT_CONTACT_MESSAGE, isDoNotContactStatus, isOptedOutStatus } from "@/lib/leadOptOut";
import { getSuggestionsForReplies, type ReplySuggestion } from "./replySuggestions";
import { lostColumns, type Lost } from "../../../../../packages/db/leadStage";

// Action Inbox: one team-scoped view of inbound replies, open Overseer nudges and
// upcoming meetings. Message has no teamId of its own, so every Message query here is
// scoped through its lead (lead.teamId).

export const REPLY_OUTCOMES = ["interested", "not_interested", "meeting_booked", "wrong_person"] as const;
export type ReplyOutcome = (typeof REPLY_OUTCOMES)[number];

const SNIPPET_LENGTH = 200;
// Tags the Email rows sendReply() writes, so the thread doesn't show them twice (their
// OUTBOUND Message row already carries the rep's plain text).
const INBOX_REPLY_KEY_PREFIX = "inbox_reply_";
const UPCOMING_MEETING_WINDOW_MS = 48 * 60 * 60 * 1000;

// Inbound content can be raw HTML (IMAP falls back to parsed.html), so strip it before
// showing it anywhere. Regex rather than an HTML parser: this only has to produce
// readable plain text, and every renderer escapes it again.
export function toPlainText(content: string) {
    return content
        .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, " ")
        .replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d)>/gi, "\n")
        .replace(/<[^>]*>/g, " ")
        .replace(/&nbsp;/gi, " ")
        .replace(/&lt;/gi, "<")
        .replace(/&gt;/gi, ">")
        .replace(/&quot;/gi, '"')
        .replace(/&#39;/gi, "'")
        .replace(/&amp;/gi, "&")
        .replace(/[ \t\f\v]+/g, " ")
        .replace(/\s*\n\s*/g, "\n")
        .trim();
}

export function toSnippet(content: string) {
    return toPlainText(content).replace(/\s+/g, " ").slice(0, SNIPPET_LENGTH);
}

function escapeHtml(value: string) {
    return value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

const inboundReplyWhere = (teamId: string) => ({ direction: "INBOUND", lead: { teamId } });

// Instagram/Facebook DMs (creator funnel, socialInbox.ts) can be answered for 24 hours after
// the person's last message.
const SOCIAL_PLATFORMS = ["INSTAGRAM", "FACEBOOK"] as const;
const isSocialPlatform = (platform: string): platform is (typeof SOCIAL_PLATFORMS)[number] =>
    (SOCIAL_PLATFORMS as readonly string[]).includes(platform);

const inboxReplySelect = {
    id: true, leadId: true, content: true, platform: true, isRead: true, sentimentScore: true, createdAt: true,
    lead: { select: {
        fullName: true, company: true, email: true, replyOutcome: true, pipelineState: true, lostAt: true,
        socialContacts: { orderBy: { lastInboundAt: "desc" }, take: 1, select: { handle: true, lastInboundAt: true } },
    } },
    emailEvent: { select: { email: { select: {
        subject: true, mailbox: { select: { teamId: true, status: true, provider: true } },
        campaign: { select: { name: true } },
        sequenceStepRuns: { take: 1, select: { enrollment: { select: { sequence: { select: { name: true } } } } } },
    } } } },
} as const satisfies Prisma.MessageSelect;

function mapInboxReply(teamId: string, reply: Prisma.MessageGetPayload<{ select: typeof inboxReplySelect }>, suggestion?: ReplySuggestion) {
    const email = reply.emailEvent?.email;
    const social = isSocialPlatform(reply.platform) ? reply.lead.socialContacts[0] : undefined;
    return {
        id: reply.id,
        leadId: reply.leadId,
        leadName: reply.lead.fullName,
        company: reply.lead.company,
        email: reply.lead.email,
        outcome: reply.lead.replyOutcome,
        pipelineState: reply.lead.pipelineState,
        lostAt: reply.lead.lostAt,
        platform: reply.platform,
        canScheduleReply: reply.platform === "EMAIL" && Boolean(reply.lead.email) && email?.mailbox?.teamId === teamId
            && email.mailbox.status === "CONNECTED" && email.mailbox.provider === "RESEND",
        subject: email?.subject ?? null,
        campaignName: email?.campaign?.name ?? null,
        sequenceName: email?.sequenceStepRuns[0]?.enrollment?.sequence?.name ?? null,
        snippet: toSnippet(reply.content),
        handle: social?.handle ?? null,
        replyWindowEndsAt: social?.lastInboundAt ? new Date(social.lastInboundAt.getTime() + REPLY_WINDOW_MS) : null,
        isRead: reply.isRead,
        sentimentScore: reply.sentimentScore,
        createdAt: reply.createdAt,
        suggestion: suggestion ?? null,
    };
}

// WhatsApp replies are stored in WhatsAppMessage, which has its own teamId, not in Message. The inbox lists
// them alongside Message replies under ids carrying this prefix, so each action knows which table to use.
const WHATSAPP_ID_PREFIX = "wa_";
const whatsAppIdOf = (id: string) => (id.startsWith(WHATSAPP_ID_PREFIX) ? id.slice(WHATSAPP_ID_PREFIX.length) : null);
const inboundWhatsAppWhere = (teamId: string) => ({ teamId, direction: "INBOUND" });

const whatsAppReplySelect = {
    id: true, leadId: true, body: true, isRead: true, createdAt: true,
    lead: { select: {
        fullName: true, company: true, email: true, phone: true, replyOutcome: true, pipelineState: true, lostAt: true,
        // The 24-hour window runs from the lead's latest message, not from this one.
        whatsappMessages: { where: { direction: "INBOUND" }, orderBy: { createdAt: "desc" }, take: 1, select: { createdAt: true } },
    } },
} as const satisfies Prisma.WhatsAppMessageSelect;

function mapWhatsAppReply(reply: Prisma.WhatsAppMessageGetPayload<{ select: typeof whatsAppReplySelect }>) {
    const lastInboundAt = reply.lead.whatsappMessages[0]?.createdAt ?? reply.createdAt;
    return {
        id: WHATSAPP_ID_PREFIX + reply.id,
        leadId: reply.leadId,
        leadName: reply.lead.fullName,
        company: reply.lead.company,
        email: reply.lead.email,
        outcome: reply.lead.replyOutcome,
        pipelineState: reply.lead.pipelineState,
        lostAt: reply.lead.lostAt,
        platform: "WHATSAPP",
        canScheduleReply: false,
        subject: null,
        campaignName: null,
        sequenceName: null,
        snippet: toSnippet(reply.body),
        handle: reply.lead.phone,
        replyWindowEndsAt: new Date(lastInboundAt.getTime() + REPLY_WINDOW_MS),
        isRead: reply.isRead,
        sentimentScore: null,
        createdAt: reply.createdAt,
        suggestion: null,
    };
}

async function findTeamWhatsAppReply(teamId: string, whatsAppId: string) {
    const reply = await prisma.whatsAppMessage.findFirst({
        where: { id: whatsAppId, ...inboundWhatsAppWhere(teamId) },
        select: { id: true, leadId: true, lead: { select: { email: true, phone: true, status: true } } },
    });
    if (!reply) throw new APIError("Reply not found", 404, "REPLY_NOT_FOUND");
    return reply;
}

export async function getInboxReply(teamId: string, id: string) {
    const whatsAppId = whatsAppIdOf(id);
    if (whatsAppId) {
        const whatsApp = await prisma.whatsAppMessage.findFirst({ where: { id: whatsAppId, ...inboundWhatsAppWhere(teamId) }, select: whatsAppReplySelect });
        if (!whatsApp) return null;
        const { getReplyDecisionLeads } = await import("./replySubsequenceStore");
        const decisions = await getReplyDecisionLeads(teamId, [whatsApp.leadId]).catch(() => new Set<string>());
        return { ...mapWhatsAppReply(whatsApp), followUpNeedsDecision: decisions.has(whatsApp.leadId) };
    }
    const reply = await prisma.message.findFirst({ where: { id, ...inboundReplyWhere(teamId) }, select: inboxReplySelect });
    if (!reply) return null;
    const suggestions = await getSuggestionsForReplies(teamId, [id]).catch(() => new Map<string, ReplySuggestion>());
    const { getReplyDecisionLeads } = await import("./replySubsequenceStore");
    const decisions = await getReplyDecisionLeads(teamId, [reply.leadId]).catch(() => new Set<string>());
    return { ...mapInboxReply(teamId, reply, suggestions.get(id)), followUpNeedsDecision: decisions.has(reply.leadId) };
}

export async function getInboxCounts(teamId: string, now = new Date()) {
    const today = localDayRange(now);
    const [unreadMessages, unreadWhatsApp, openNudges, meetingsToday] = await Promise.all([
        prisma.message.count({ where: { ...inboundReplyWhere(teamId), isRead: false } }),
        prisma.whatsAppMessage.count({ where: { ...inboundWhatsAppWhere(teamId), isRead: false } }),
        prisma.overseerNudge.count({ where: { teamId, status: "OPEN" } }),
        prisma.meeting.count({ where: { teamId, startTime: { gte: today.start, lt: today.end } } }),
    ]);
    return { unreadReplies: unreadMessages + unreadWhatsApp, openNudges, meetingsToday };
}

export async function getInbox(teamId: string, options: { page: number; limit: number }, now = new Date()) {
    const { page, limit } = options;
    // Two sources, one newest-first list: take the newest page*limit of each, merge, then cut out the page.
    const newest = page * limit;
    const [messageReplies, whatsAppReplies, totalMessages, totalWhatsApp, nudges, meetings, counts] = await Promise.all([
        prisma.message.findMany({
            where: inboundReplyWhere(teamId),
            orderBy: { createdAt: "desc" },
            take: newest,
            select: inboxReplySelect,
        }),
        prisma.whatsAppMessage.findMany({
            where: inboundWhatsAppWhere(teamId),
            orderBy: { createdAt: "desc" },
            take: newest,
            select: whatsAppReplySelect,
        }),
        prisma.message.count({ where: inboundReplyWhere(teamId) }),
        prisma.whatsAppMessage.count({ where: inboundWhatsAppWhere(teamId) }),
        prisma.overseerNudge.findMany({
            where: { teamId, status: "OPEN" },
            orderBy: { createdAt: "desc" },
            take: 50,
        }),
        prisma.meeting.findMany({
            where: { teamId, startTime: { gte: now, lte: new Date(now.getTime() + UPCOMING_MEETING_WINDOW_MS) } },
            orderBy: { startTime: "asc" },
            select: {
                id: true,
                title: true,
                startTime: true,
                endTime: true,
                leadId: true,
                lead: { select: { fullName: true, company: true, email: true } },
            },
        }),
        getInboxCounts(teamId, now),
    ]);

    const pageItems = [
        ...messageReplies.map((reply) => ({ kind: "message" as const, reply })),
        ...whatsAppReplies.map((reply) => ({ kind: "whatsapp" as const, reply })),
    ].sort((a, b) => b.reply.createdAt.getTime() - a.reply.createdAt.getTime()).slice(newest - limit, newest);
    const pageMessageIds = pageItems.flatMap((item) => (item.kind === "message" ? [item.reply.id] : []));

    // Suggestions are an extra: a failure reading them must not hide the whole inbox.
    const suggestions = await getSuggestionsForReplies(teamId, pageMessageIds).catch(
        () => new Map<string, ReplySuggestion>()
    );

    const { getReplyDecisionLeads } = await import("./replySubsequenceStore");
    const decisions = await getReplyDecisionLeads(teamId, pageItems.map((item) => item.reply.leadId)).catch(() => new Set<string>());
    return {
        replies: {
            items: pageItems.map((item) => ({
                ...(item.kind === "message" ? mapInboxReply(teamId, item.reply, suggestions.get(item.reply.id)) : mapWhatsAppReply(item.reply)),
                followUpNeedsDecision: decisions.has(item.reply.leadId),
            })),
            page,
            limit,
            total: totalMessages + totalWhatsApp,
        },
        nudges,
        meetings,
        counts,
    };
}

export async function getThread(teamId: string, leadId: string) {
    const lead = await prisma.lead.findFirst({
        where: { id: leadId, teamId },
        select: { id: true, fullName: true, company: true, email: true, jobTitle: true, status: true, replyOutcome: true, pipelineState: true, lostReason: true, lostNote: true },
    });
    if (!lead) throw new APIError("Lead not found", 404, "LEAD_NOT_FOUND");

    // Campaign/sequence sends only write Email rows (no Message), so the rep's own outbound
    // emails come from there; Message holds the inbound replies and inbox-sent replies.
    // WhatsApp messages, both ways, live in WhatsAppMessage; the lead lookup above scopes them to the team.
    const [messages, emails, whatsapp] = await Promise.all([
        prisma.message.findMany({
            where: { leadId, status: { not: "draft" } },
            orderBy: { createdAt: "asc" },
            select: { id: true, direction: true, platform: true, sender: true, content: true, isRead: true, sentimentScore: true, createdAt: true },
        }),
        prisma.email.findMany({
            where: {
                leadId,
                campaign: { teamId },
                OR: [{ idempotencyKey: null }, { NOT: { idempotencyKey: { startsWith: INBOX_REPLY_KEY_PREFIX } } }],
            },
            orderBy: { createdAt: "asc" },
            select: { id: true, body: true, createdAt: true, mailbox: { select: { displayName: true, email: true } } },
        }),
        prisma.whatsAppMessage.findMany({
            where: { leadId },
            orderBy: { createdAt: "asc" },
            select: { id: true, body: true, direction: true, status: true, createdAt: true, providerTimestamp: true },
        }),
    ]);

    const timeline = [
        ...messages.map(({ content, ...message }) => ({ ...message, text: toPlainText(content) })),
        ...emails.map((email) => ({
            id: `email-${email.id}`,
            direction: "OUTBOUND",
            platform: "EMAIL",
            sender: email.mailbox?.displayName || email.mailbox?.email || null,
            isRead: true,
            sentimentScore: null,
            createdAt: email.createdAt,
            text: toPlainText(email.body),
        })),
        ...whatsapp.map((message) => ({
            id: `whatsapp-${message.id}`,
            direction: message.direction === "INBOUND" ? "INBOUND" : "OUTBOUND",
            platform: "WHATSAPP",
            sender: null,
            isRead: true,
            sentimentScore: null,
            // Meta's own send time when we have it (inbound), so a late webhook doesn't misplace the message.
            createdAt: message.providerTimestamp ?? message.createdAt,
            ...(message.direction === "INBOUND" ? {} : { deliveryStatus: message.status }),
            // Template sends are stored by name only (sequenceService); say so instead of showing the raw marker.
            text: message.body.startsWith("[template] ") ? `Sent WhatsApp template "${message.body.slice(11)}" (filled-in text not stored)` : message.body,
        })),
    ].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());

    return { lead, messages: timeline };
}

export async function markReplyRead(teamId: string, messageId: string) {
    const whatsAppId = whatsAppIdOf(messageId);
    const result = whatsAppId
        ? await prisma.whatsAppMessage.updateMany({ where: { id: whatsAppId, ...inboundWhatsAppWhere(teamId) }, data: { isRead: true } })
        : await prisma.message.updateMany({ where: { id: messageId, ...inboundReplyWhere(teamId) }, data: { isRead: true } });
    if (result.count === 0) throw new APIError("Reply not found", 404, "REPLY_NOT_FOUND");
}

async function findTeamReply(teamId: string, messageId: string) {
    const message = await prisma.message.findFirst({
        where: { id: messageId, ...inboundReplyWhere(teamId) },
        select: {
            id: true,
            leadId: true,
            platform: true,
            createdAt: true,
            lead: { select: { email: true, status: true, replyOutcome: true } },
            emailEvent: {
                select: {
                    email: { select: { id: true, subject: true, campaignId: true, mailboxId: true } },
                },
            },
        },
    });
    if (!message) throw new APIError("Reply not found", 404, "REPLY_NOT_FOUND");
    return message;
}

async function recordScheduledReply(
    input: { key: string; leadId: string; userId: string; messageId: string; content: string; sentAt: Date },
    repairing = false,
) {
    return prisma.$transaction(async (tx) => {
        // Older scheduled sends wrote outbound messages without a deterministic ID.
        const legacy = repairing ? await tx.message.findFirst({
            where: {
                leadId: input.leadId, direction: "OUTBOUND", platform: "EMAIL", status: "sent",
                content: input.content, createdAt: { gte: input.sentAt, lte: new Date(input.sentAt.getTime() + 60_000) },
            },
            select: { id: true },
        }) : null;
        const user = legacy ? null : await tx.user.findUnique({ where: { id: input.userId }, select: { name: true } });
        const message = legacy ?? await tx.message.upsert({
            where: { id: input.key },
            update: {},
            create: {
                id: input.key, leadId: input.leadId, content: input.content, createdAt: input.sentAt,
                direction: "OUTBOUND", platform: "EMAIL", sender: user?.name || "Me", status: "sent", isRead: true,
            },
        });
        await tx.message.update({ where: { id: input.messageId }, data: { isRead: true } });
        return message;
    });
}

// Sends through the mailbox that sent the original outbound email, via that provider's own
// send function. Deliberately not emailService.sendEmail: that refuses leads whose status
// is "replied" (exactly the state here), injects tracking/unsubscribe links, and falls back
// to another mailbox or the legacy SMTP config, which would break "reply from the same mailbox".
export class ReplyStepMailboxHoldError extends APIError {
    constructor(code: string, readonly until: Date | null) {
        super("The mailbox is temporarily at its sending limit.", 409, code);
    }
}

export async function sendReply(input: { teamId: string; userId: string; messageId: string; content: string; scheduledJobId?: string; expectedRecipient?: string; subsequence?: { mailboxId: string; earlierJobIds: string[]; beforeProvider: () => Promise<void> } }) {
    const { teamId, userId, messageId, content } = input;
    const whatsAppId = whatsAppIdOf(messageId);
    if (whatsAppId) {
        if (input.scheduledJobId) throw new APIError("The scheduled reply requires an email thread", 409, "REPLY_PLATFORM_CHANGED");
        return sendWhatsAppReply(teamId, userId, whatsAppId, content);
    }
    const reply = await findTeamReply(teamId, messageId);
    if (input.scheduledJobId && reply.platform !== "EMAIL") throw new APIError("The scheduled reply requires an email thread", 409, "REPLY_PLATFORM_CHANGED");
    if (isSocialPlatform(reply.platform)) {
        assertNotDoNotContact(reply.lead.status);
        const { onLeadHumanAction } = await import("./replySubsequenceService");
        await onLeadHumanAction(teamId, reply.leadId, userId, "manual_reply");
        return sendSocialReply({ teamId, userId, leadId: reply.leadId, replyMessageId: reply.id, platform: reply.platform, content });
    }
    if (reply.platform !== "EMAIL") {
        throw new APIError("Only email replies can be answered from the inbox", 400, "UNSUPPORTED_PLATFORM");
    }
    const scheduledKey = input.scheduledJobId ? INBOX_REPLY_KEY_PREFIX + input.scheduledJobId : null;
    if (scheduledKey) {
        const priorSend = await prisma.email.findUnique({
            where: { idempotencyKey: scheduledKey, leadId: reply.leadId, campaign: { teamId } },
            select: { createdAt: true },
        });
        if (priorSend) {
            await recordScheduledReply({
                key: scheduledKey, leadId: reply.leadId, userId, messageId: reply.id, content, sentAt: priorSend.createdAt,
            }, true);
            return { alreadySent: true };
        }
    }

    const to = reply.lead.email;
    if (!to) throw new APIError("Lead has no email address", 400, "LEAD_EMAIL_MISSING");
    if (input.expectedRecipient && to.trim().toLowerCase() !== input.expectedRecipient) {
        throw new APIError("The recipient address changed after approval", 409, "RECIPIENT_CHANGED");
    }

    // Scheduled replies run their own, wider status check below.
    if (!scheduledKey && isOptedOutStatus(reply.lead.status)) {
        throw new APIError("This lead is opted out of email or their address bounced.", 409, "LEAD_DO_NOT_CONTACT");
    }

    const { isSuppressed, sendViaGmailMailbox } = await import("@/modules/email-campaigner/service/googleMailboxService");
    if (await isSuppressed(teamId, to)) {
        throw new APIError("Recipient is on the suppression list", 409, "RECIPIENT_SUPPRESSED");
    }

    const { guardrailService } = await import("@/modules/governance/service/guardrailService");
    const validation = await guardrailService.evaluate(teamId, content);
    if (!validation.isSafe) {
        throw new APIError(validation.violations[0]?.reason || "Content blocked by guardrails", 403, "GUARDRAIL_BLOCKED");
    }

    // Resend replies can lack emailEventId (that create is best-effort), so fall back to the
    // lead's most recent outbound email in this team that has a mailbox.
    const original = reply.emailEvent?.email?.mailboxId
        ? reply.emailEvent.email
        : await prisma.email.findFirst({
              where: { leadId: reply.leadId, campaign: { teamId }, mailboxId: { not: null } },
              orderBy: { createdAt: "desc" },
              select: { id: true, subject: true, campaignId: true, mailboxId: true },
          });
    const mailbox = original?.mailboxId
        ? await prisma.connectedMailbox.findFirst({
              where: { id: original.mailboxId, teamId, status: "CONNECTED" },
              select: { id: true, provider: true, metadata: true, team: { select: { sendSafety: true } } },
          })
        : null;
    if (!original || !mailbox) {
        throw new APIError("The mailbox that sent the original email is not connected", 409, "MAILBOX_UNAVAILABLE");
    }

    if (scheduledKey && input.scheduledJobId) {
        if (mailbox.provider !== "RESEND" || !reply.emailEvent?.email?.mailboxId || (input.subsequence && input.subsequence.mailboxId !== mailbox.id)) {
            throw new APIError("The original Resend mailbox is required", 409, "MAILBOX_UNAVAILABLE");
        }
        if (["opt_out", "unsubscribed", "do_not_contact", "dnc", "bounced", "lost", "closed_lost", "stopped"].includes(reply.lead.status.toLowerCase())
            || ["not_interested", "wrong_person", "meeting_booked"].includes(reply.lead.replyOutcome ?? "")) {
            throw new APIError("The lead's current status blocks this scheduled reply", 409, "REPLY_BLOCKED");
        }
        const earlierJobIds = input.subsequence?.earlierJobIds ?? [];
        const earlierReplyKeys = earlierJobIds.map(id => INBOX_REPLY_KEY_PREFIX + id);
        const newer = await prisma.message.findFirst({ where: {
            id: earlierReplyKeys.length ? { notIn: [reply.id, ...earlierReplyKeys] } : { not: reply.id }, leadId: reply.leadId, ...(input.subsequence ? {} : { platform: "EMAIL" }), createdAt: { gte: reply.createdAt },
            direction: { in: ["INBOUND", "OUTBOUND"] }, NOT: { status: "draft" },
        }, select: { id: true } });
        const newerEmail = newer ? null : await prisma.email.findFirst({
            where: {
                leadId: reply.leadId, campaign: { teamId },
                AND: [
                    { OR: [{ idempotencyKey: null }, { idempotencyKey: earlierReplyKeys.length ? { notIn: [scheduledKey, ...earlierReplyKeys] } : { not: scheduledKey } }] },
                    { OR: [{ trackingId: null }, { trackingId: earlierJobIds.length ? { notIn: [input.scheduledJobId, ...earlierJobIds] } : { not: input.scheduledJobId } }] },
                ],
                OR: [
                    { createdAt: { gte: reply.createdAt }, status: { in: ["sent", "delivered", "opened", "clicked", "replied", "bounced", "complained", "unsubscribed"] } },
                    { events: { some: { type: "SENT", createdAt: { gte: reply.createdAt } } } },
                ],
            },
            select: { id: true },
        });
        if (newer || newerEmail) throw new APIError("A newer message is in this thread. Review it before replying.", 409, "THREAD_CHANGED");
    } else if (mailbox.provider === "RESEND") {
        const scheduled = await scheduledInboxReplyStatus(teamId, messageId);
        if (scheduled && ["queued", "pending", "running", "processing"].includes(scheduled.status)) {
            throw new APIError("Cancel the scheduled reply before sending manually", 409, "REPLY_ALREADY_SCHEDULED");
        }
    }

    const { mailboxSendingHold } = await import("@/modules/overseer/mailboxReputationHold");
    const purpose = input.scheduledJobId ? "scheduled_reply" : "conversation_reply";
    const hold = mailboxSendingHold(mailbox.metadata, mailbox.team?.sendSafety, purpose);
    if (hold) throw new APIError("This mailbox is held. Review its Domain Health before sending a reply.", 409, hold);

    if (!input.scheduledJobId) {
        const { onLeadHumanAction } = await import("./replySubsequenceService");
        await onLeadHumanAction(teamId, reply.leadId, userId, "manual_reply");
    }
    const subject = /^re:/i.test(original.subject) ? original.subject : `Re: ${original.subject}`;
    const html = escapeHtml(content).replace(/\r?\n/g, "<br>");
    const trackingId = input.scheduledJobId || crypto.randomUUID();

    let outcome:
        | { success: true; messageId?: string; threadId?: string; deliveryProvider: "RESEND" | "SMTP" | "GMAIL_API" }
        | { success: false; error: string; code?: string; until?: Date | null };
    if (mailbox.provider === "RESEND") {
        const { sendViaResendMailbox } = await import("@/modules/email-campaigner/service/resendMailboxService");
        outcome = await sendViaResendMailbox({ teamId, mailboxId: mailbox.id, to, subject, html, trackingId, purpose,
            ...(scheduledKey ? { idempotencyKey: scheduledKey } : {}),
            ...(input.subsequence ? { beforeProvider: input.subsequence.beforeProvider } : {}) });
    } else if (mailbox.provider === "SMTP") {
        const { sendViaSmtpMailbox } = await import("@/modules/email-campaigner/service/smtpConfigService");
        outcome = await sendViaSmtpMailbox({ teamId, mailboxId: mailbox.id, to, subject, html, purpose });
    } else {
        outcome = await sendViaGmailMailbox({ teamId, mailboxId: mailbox.id, to, subject, html, purpose });
    }
    if (!outcome.success) {
        if (input.subsequence && (outcome.code === "DAILY_LIMIT" || outcome.code === "THROTTLED")) {
            throw new ReplyStepMailboxHoldError(outcome.code, outcome.until ?? null);
        }
        throw new APIError("Failed to send reply", 502, (input.subsequence && outcome.code) || outcome.error);
    }

    // An Email row is what the reply-sync paths match the lead's next answer against
    // (IMAP by providerId, Gmail by threadId, Resend by trackingId), so persist one.
    const sentEmail = await prisma.email.create({
        data: {
            leadId: reply.leadId,
            campaignId: original.campaignId,
            mailboxId: mailbox.id,
            subject,
            body: html,
            status: "sent",
            deliveryProvider: outcome.deliveryProvider,
            trackingId,
            idempotencyKey: `${INBOX_REPLY_KEY_PREFIX}${trackingId}`,
            ...(outcome.messageId ? { providerId: outcome.messageId } : {}),
            ...(outcome.threadId ? { threadId: outcome.threadId } : {}),
        },
    });

    if (scheduledKey) {
        return recordScheduledReply({
            key: scheduledKey, leadId: reply.leadId, userId, messageId: reply.id, content, sentAt: sentEmail.createdAt,
        });
    }

    const user = await prisma.user.findUnique({ where: { id: userId }, select: { name: true } });
    const message = await prisma.message.create({
        data: {
            leadId: reply.leadId,
            content,
            direction: "OUTBOUND",
            platform: "EMAIL",
            sender: user?.name || "Me",
            status: "sent",
            isRead: true,
        },
    });
    await prisma.message.update({ where: { id: reply.id }, data: { isRead: true } });
    return message;
}

export async function scheduleInboxReply(input: { teamId: string; userId: string; messageId: string; content: string; sendAt: Date; delayHours?: 1 | 24 }) {
    if (input.delayHours !== undefined) {
        const { resolveReplyFlowSettings } = await import("@/lib/replyFlowSettings");
        const team = await prisma.team.findUnique({ where: { id: input.teamId }, select: { sendSafety: true } });
        const settings = resolveReplyFlowSettings(team?.sendSafety);
        if (!settings.scheduledReplies || !settings.delayChoices.includes(input.delayHours)) {
            throw new APIError("This reply timing is disabled in Settings.", 409, "SCHEDULE_DISABLED");
        }
    }
    const reply = await findTeamReply(input.teamId, input.messageId);
    if (input.delayHours !== undefined) {
        const { readReplyPlan } = await import("./replySubsequenceStore");
        const plan = await readReplyPlan({ teamId: input.teamId, leadId: reply.leadId });
        if (plan?.status === "active") {
            throw new APIError("Schedule this follow-up from the active plan.", 409, "FOLLOW_UP_PLAN_ACTIVE");
        }
    }
    const mailboxId = reply.emailEvent?.email?.mailboxId;
    const mailbox = mailboxId ? await prisma.connectedMailbox.findFirst({ where: {
        id: mailboxId, teamId: input.teamId, status: "CONNECTED", provider: "RESEND",
    }, select: { id: true } }) : null;
    if (reply.platform !== "EMAIL" || !mailbox || !reply.lead.email) {
        throw new APIError("Scheduling requires a reply from a connected Resend mailbox", 409, "MAILBOX_UNAVAILABLE");
    }
    const { JobQueue } = await import("@/lib/queue");
    const { encryptCredential } = await import("@/lib/security/credentialVault");
    const approvedReply = await encryptCredential(JSON.stringify({ content: input.content, recipient: reply.lead.email.trim().toLowerCase() }));
    const job = await JobQueue.enqueue("scheduled_inbox_reply", {
        teamId: input.teamId, userId: input.userId, messageId: input.messageId, approvedReply,
        ...(input.delayHours === undefined ? {} : { delayHours: input.delayHours }),
    }, {
        teamId: input.teamId, processAt: input.sendAt, expiresAt: new Date(input.sendAt.getTime() + 12 * 3_600_000),
        idempotencyKey: `scheduled_inbox_reply:${input.teamId}:${input.messageId}`,
    });
    if (!["queued", "pending", "running", "processing"].includes(job.status)) {
        throw new APIError("This reply has already had a scheduled send. Check the Inbox before sending again.", 409, "REPLY_ALREADY_SCHEDULED");
    }
    return { scheduled: true, sendAt: job.processAt, status: job.status };
}

export async function scheduledInboxReplyStatus(teamId: string, messageId: string) {
    const job = await prisma.job.findFirst({
        where: { teamId, type: "scheduled_inbox_reply", OR: [
            { idempotencyKey: `scheduled_inbox_reply:${teamId}:${messageId}` },
            { status: "cancelled", result: { path: ["cancelledReplyId"], equals: messageId } },
        ] },
        orderBy: { createdAt: "desc" },
        select: { processAt: true, status: true, result: true },
    });
    const skipped = (job?.result as { skipped?: string } | null)?.skipped;
    return job ? { sendAt: job.processAt, status: skipped ? "skipped" : job.status } : null;
}

export async function cancelScheduledInboxReply(teamId: string, messageId: string) {
    const cancelled = await prisma.job.updateMany({ where: {
        teamId, type: "scheduled_inbox_reply", idempotencyKey: `scheduled_inbox_reply:${teamId}:${messageId}`, status: { in: ["queued", "pending"] },
    }, data: { status: "cancelled", completedAt: new Date(), idempotencyKey: null, payload: {}, result: { cancelledReplyId: messageId } } });
    if (!cancelled.count) throw new APIError("The scheduled reply is no longer waiting to send", 409, "REPLY_NOT_QUEUED");
}

// For replies on channels other than email. Email replies also stop on delivery states.
function assertNotDoNotContact(status: string) {
    if (isDoNotContactStatus(status)) throw new APIError(DO_NOT_CONTACT_MESSAGE, 409, "LEAD_DO_NOT_CONTACT");
}

// Same checks as the manual send route (routes/whatsapp/send): a lead not marked do not contact, the team's own
// number, the whatsapp_outbound feature, the consent ledger (a lead who messaged first may be answered for 24 hours) and the 24-hour
// free-text window. Template messages are not sent from the inbox.
async function sendWhatsAppReply(teamId: string, userId: string, whatsAppId: string, content: string) {
    const reply = await findTeamWhatsAppReply(teamId, whatsAppId);
    assertNotDoNotContact(reply.lead.status);
    const phone = reply.lead.phone;
    if (!phone) throw new APIError("This lead has no phone number to reply to", 400, "LEAD_PHONE_MISSING");

    const { getTeamWabaConfig } = await import("@/modules/whatsapp/wabaCredentials");
    const waba = await getTeamWabaConfig(teamId);
    if (!waba) throw new APIError("WhatsApp is not connected for your team. Connect it in Settings to send messages.", 409, "WABA_NOT_CONNECTED");

    const { FeatureFlagService } = await import("@/lib/flags/service");
    if (!await FeatureFlagService.isEnabled("whatsapp_outbound", teamId)) {
        throw new APIError("WhatsApp sending is not turned on for your team.", 403, "WHATSAPP_OUTBOUND_DISABLED");
    }

    const { ConsentService } = await import("@/modules/whatsapp/ConsentService");
    const consent = await ConsentService.validateConsent(reply.leadId);
    if (!consent.hasConsent) throw new APIError(consent.reason ?? "This lead has not agreed to WhatsApp messages", 409, "WHATSAPP_NO_CONSENT");

    const { TemplateGuard } = await import("@/modules/whatsapp/TemplateGuard");
    const freeText = await TemplateGuard.validateMessage(reply.leadId, content, false);
    if (!freeText.isValid) throw new APIError("The 24-hour reply window has closed. You can reply once they message you again.", 409, "WHATSAPP_WINDOW_CLOSED");

    const { guardrailService } = await import("@/modules/governance/service/guardrailService");
    const validation = await guardrailService.evaluate(teamId, content);
    if (!validation.isSafe) {
        throw new APIError(validation.violations[0]?.reason || "Content blocked by guardrails", 403, "GUARDRAIL_BLOCKED");
    }

    const { holdWhatsAppSend, whatsAppApprovalRequired } = await import("@/modules/governance/messageApproval");
    if (await whatsAppApprovalRequired(teamId)) {
        const held = await holdWhatsAppSend({ teamId, userId, leadId: reply.leadId, message: content, payload: { teamId, leadId: reply.leadId, userId, isTemplate: false, replyMessageId: reply.id } });
        if (held.send || held.held !== "approval") throw new APIError("Approval could not be requested for this reply.", 502, "APPROVAL_NOT_REQUESTED");
        return { sent: false, pendingApproval: true, approvalId: held.approvalId, platform: "WHATSAPP" };
    }

    const { onLeadHumanAction } = await import("./replySubsequenceService");
    await onLeadHumanAction(teamId, reply.leadId, userId, "manual_reply");

    const { WhatsAppService } = await import("@/services/WhatsAppService");
    const sent = await WhatsAppService.sendMessage(reply.leadId, content, false, phone, waba).catch(() => null);
    if (!sent) throw new APIError("WhatsApp didn't accept the message. Check the conversation in WhatsApp before sending again.", 502, "SEND_FAILED");

    await TemplateGuard.recordMessageSent(reply.leadId, content, false, sent.providerMessageId);
    await prisma.whatsAppMessage.update({ where: { id: reply.id }, data: { isRead: true } });
    return { sent: true, platform: "WHATSAPP" };
}

// Stops the lead's sequences for every outcome, not only interested/meeting_booked: a
// not_interested or wrong_person lead must not keep getting follow-ups either.
export async function markReplyOutcome(teamId: string, messageId: string, outcome: ReplyOutcome, actorId?: string) {
    const whatsAppId = whatsAppIdOf(messageId);
    const reply = whatsAppId ? await findTeamWhatsAppReply(teamId, whatsAppId) : await findTeamReply(teamId, messageId);
    const leadId = reply.leadId;

    if (actorId && outcome !== "interested") {
        const { onLeadHumanAction } = await import("./replySubsequenceService");
        await onLeadHumanAction(teamId, leadId, actorId, "manual_outcome");
    }
    await prisma.lead.update({ where: { id: leadId }, data: { replyOutcome: outcome } });

    const transitions = await import("@/lib/crm/leadStageTransitions");
    if (outcome === "meeting_booked") await transitions.advanceLeadAfterMeetingScheduled(prisma, { leadId, teamId, userId: actorId });
    if (outcome === "not_interested") await transitions.advanceLeadToLost(prisma, { leadId, teamId, userId: actorId });

    const { SequenceService } = await import("@/modules/email-campaigner/service/sequenceService");
    const { stopped } = await SequenceService.stopEnrollmentsForLead(teamId, leadId, `EXIT_REPLY_${outcome.toUpperCase()}`);

    if (whatsAppId) await prisma.whatsAppMessage.update({ where: { id: reply.id }, data: { isRead: true } });
    else await prisma.message.update({ where: { id: reply.id }, data: { isRead: true } });
    return { leadId, outcome, stoppedEnrollments: stopped };
}

// Why the lead said no, added after markReplyOutcome closed it. Only the reason is written: closing the lead again would
// replace an opt-out saved since then.
export async function saveReplyLostReason(teamId: string, messageId: string, lost: Lost) {
    const whatsAppId = whatsAppIdOf(messageId);
    const { leadId } = whatsAppId ? await findTeamWhatsAppReply(teamId, whatsAppId) : await findTeamReply(teamId, messageId);
    const { count } = await prisma.lead.updateMany({
        where: { id: leadId, teamId, pipelineState: "CLOSED_LOST", status: { notIn: ["WON", "CLOSED_WON"] } },
        data: lostColumns(lost),
    });
    if (count === 0) throw new APIError("This lead is no longer lost, so the reason was not saved. Reload the page and try again.", 409, "LEAD_CHANGED");
    return { leadId };
}

// The rep's one click for "asked not to be contacted": adds the lead's email to the team
// suppression list (checked by campaign sends, sequence runs and inbox replies), then
// applies the not_interested outcome so the lead is closed and its sequences stop.
export async function markReplyDoNotContact(teamId: string, messageId: string, userId: string) {
    const whatsAppId = whatsAppIdOf(messageId);
    if (whatsAppId) {
        // On WhatsApp the opt-out is the consent ledger (checked by every WhatsApp send); the email,
        // when the lead has one, is suppressed too.
        const whatsApp = await findTeamWhatsAppReply(teamId, whatsAppId);
        const { ConsentService } = await import("@/modules/whatsapp/ConsentService");
        await ConsentService.revokeConsent(whatsApp.leadId, userId, "Asked not to be contacted (Inbox)", "WHATSAPP");
        if (whatsApp.lead.email) {
            const { recordSuppression } = await import("@/modules/email-campaigner/service/googleMailboxService");
            await recordSuppression({ teamId, email: whatsApp.lead.email, reason: "UNSUBSCRIBE", source: "INBOX", leadId: whatsApp.leadId, createdBy: userId });
        }
        const result = await markReplyOutcome(teamId, messageId, "not_interested", userId);
        return { ...result, suppressed: true };
    }
    const reply = await findTeamReply(teamId, messageId);
    const email = reply.lead.email;
    if (!email) throw new APIError("Lead has no email address to suppress", 400, "LEAD_EMAIL_MISSING");

    const { recordSuppression } = await import("@/modules/email-campaigner/service/googleMailboxService");
    await recordSuppression({ teamId, email, reason: "UNSUBSCRIBE", source: "INBOX", leadId: reply.leadId, createdBy: userId });

    const result = await markReplyOutcome(teamId, messageId, "not_interested", userId);
    return { ...result, suppressed: true };
}
