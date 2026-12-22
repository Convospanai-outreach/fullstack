import { sameEmail } from "@/lib/crm/emailMatch";
import { NextRequest, NextResponse } from "next/server";
import { logWebhookRejected } from "@/lib/webhookRejection";
import { verifySvixSignature } from "@/lib/webhooks/verifySvixSignature";
import { decryptCredential } from "@/lib/security/credentialVault";
import {
  advanceLeadAfterEmailOpened,
  advanceLeadAfterEmailClicked,
  advanceLeadAfterReply,
} from "@/lib/crm/leadStageTransitions";
import { internalErrorMessage } from "@/lib/internalError";
import { replyBodyText } from "@/modules/email-campaigner/service/replyBody";
import { resendFeedbackPayload } from "@/modules/email-campaigner/service/resendFeedback";
import type { EmailBouncedEvent, EmailFailedEvent } from "resend";
import { captureException } from "@/lib/sentry";
import { recordDetachedFeedback } from "@/modules/email-campaigner/service/detachedEmail";
import { secondsAfterSend } from "@/modules/lead-stage/leadEvidence";
import { MIN_CLICK_SECONDS } from "@/modules/lead-stage/leadPoints";

// Moved here from apps/web (which sleeps on Render's free tier, delaying webhook
// delivery/retries) so this always-on apps/api service receives Resend's webhooks
// directly. See apps/web/src/app/(dashboard)/settings/mailboxes/page.tsx for the
// webhook URL shown to users, and apps/web/src/app/setup/page.tsx for the other
// reference to it.

export const runtime = "nodejs";

interface ResendWebhookEvent {
  type: string;
  created_at?: string;
  data: {
    email_id?: string;
    to?: string[];
    from?: string;
    subject?: string;
    click?: { link?: string; timestamp?: string };
    bounce?: Partial<EmailBouncedEvent["data"]["bounce"]>;
    failed?: Partial<EmailFailedEvent["data"]["failed"]>;
  };
}

// Matches the plus-addressed reply-to ResendProvider generates: reply+<trackingId>@<team's own inbound domain>
const REPLY_ADDRESS_PATTERN = /^reply\+([^@]+)@/i;

function extractTrackingIdFromReceivedEvent(event: ResendWebhookEvent): string | null {
  for (const address of event.data?.to || []) {
    const match = REPLY_ADDRESS_PATTERN.exec(address.trim());
    if (match) return match[1] as string;
  }
  return null;
}

// A click or reply is the strongest engagement signal a lead can produce - re-score
// immediately so intentScore/leadScore/churnRisk/clusterLabel (and pipeline-state
// auto-advancement) reflect it right away instead of waiting for the next batch
// scoring run or a manual "Rescore" click on the lead detail page. Best-effort:
// scoring failure must never fail the webhook itself.
async function rescoreLead(leadId: string | null): Promise<void> {
  if (!leadId) return;
  try {
    const { leadScoringService } = await import("@/modules/scoring/service/LeadScoringService");
    await leadScoringService.scoreAndPersist(leadId);
  } catch {
    // best-effort
  }
}

// Resend's own time: a delivery can be late or retried.
function clickTime(event: ResendWebhookEvent): Date {
  const at = new Date(event.data.click?.timestamp ?? event.created_at ?? "");
  return Number.isNaN(at.getTime()) ? new Date() : at;
}

// A mail scanner opens links seconds after sending. A person's later click takes its place as the email's first click,
// because one that came that fast never counts for the lead.
async function replaceScannerClick(email: { id: string; createdAt: Date; clickedAt: Date | null }, at: Date): Promise<boolean> {
  if (!email.clickedAt) return false;
  const { prisma } = await import("@/lib/db");
  const sent = await prisma.emailEvent.findFirst({ where: { emailId: email.id, type: "SENT" }, select: { createdAt: true } });
  if (secondsAfterSend(email.clickedAt, email, sent) >= MIN_CLICK_SECONDS || secondsAfterSend(at, email, sent) < MIN_CLICK_SECONDS) return false;
  const replaced = await prisma.email.updateMany({ where: { id: email.id, clickedAt: email.clickedAt }, data: { clickedAt: at } });
  return replaced.count > 0;
}

function stripHtml(html: string): string {
  return html
    // Match closing tags with any whitespace before ">" (e.g. "</script >"), and an
    // unterminated <script>/<style> block through to the end of the string, so no
    // raw markup or script source can survive into the plain-text preview.
    .replace(/<style[\s\S]*?(<\/style\s*>|$)/gi, "")
    .replace(/<script[\s\S]*?(<\/script\s*>|$)/gi, "")
    .replace(/<[^>]+>/g, " ")
    // Defense in depth: escape any angle brackets a malformed tag left behind, so
    // the result can never be re-interpreted as markup by a downstream renderer.
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\s+/g, " ")
    .trim();
}

// Resend's "email.received" webhook payload only carries metadata (from/to/subject/message_id) -
// the actual reply text/html has to be fetched separately via the receiving-emails API, using
// this specific mailbox's own Resend API key (each team brings its own Resend account).
async function fetchReceivedEmailBody(mailbox: { encryptedAccessToken: unknown }, emailId: string): Promise<{ content: string; quotedOnly: boolean; from: string } | null> {
  try {
    const apiKey = await decryptCredential(mailbox.encryptedAccessToken as any);
    if (!apiKey) return null;
    const { Resend } = await import("resend");
    const resend = new Resend(apiKey);
    const { data, error } = await resend.emails.receiving.get(emailId);
    if (error || !data) return null;
    // Cut the quote from the HTML before flattening it: stripHtml drops the line breaks that mark it.
    const own = replyBodyText(data.text, data.html);
    const content = data.text?.trim() ? own : stripHtml(own);
    return { content, quotedOnly: !content && Boolean(data.text?.trim() || data.html?.trim()), from: data.from };
  } catch {
    return null;
  }
}

/**
 * Every team brings its own Resend account, its own inbound-receiving domain, and its own
 * webhook signing secret (stored per-mailbox, see /integrations/resend/connect). This
 * endpoint is a single shared broker for all tenants, so it must identify which mailbox/team
 * an incoming event belongs to BEFORE it can know which secret to verify the signature against.
 */
async function resolveCandidateMailbox(event: ResendWebhookEvent) {
  const { prisma } = await import("@/lib/db");

  const emailSelect = {
    id: true,
    leadId: true,
    campaignId: true,
    mailboxId: true,
    trackingId: true,
    createdAt: true,
    openedAt: true,
    clickedAt: true,
    repliedAt: true,
  } as const;

  if (event.type === "email.received") {
    const trackingId = extractTrackingIdFromReceivedEvent(event);
    if (!trackingId) return null;
    const email = await prisma.email.findFirst({
      where: { OR: [{ id: trackingId }, { trackingId }] },
      select: emailSelect,
    });
    if (!email?.mailboxId) return null;
    const mailbox = await prisma.connectedMailbox.findUnique({ where: { id: email.mailboxId } });
    return mailbox ? { email, mailbox } : null;
  }

  const emailId = event.data?.email_id;
  if (!emailId) return null;
  const email = await prisma.email.findFirst({
    where: { providerId: emailId },
    select: emailSelect,
  });
  if (!email?.mailboxId) return null;
  const mailbox = await prisma.connectedMailbox.findUnique({ where: { id: email.mailboxId } });
  return mailbox ? { email, mailbox } : null;
}

// The email's lead was deleted: keep the delivery record and the suppression list right, and touch nothing else.
async function recordResendForDeletedLead(
  event: ResendWebhookEvent,
  email: { id: string; campaignId: string; trackingId: string | null; openedAt: Date | null; clickedAt: Date | null },
  teamId: string,
  mailbox: any,
) {
  const type = ({
    "email.delivered": "DELIVERED",
    "email.delivery_delayed": "DELIVERY_DELAYED",
    "email.failed": "DELIVERY_FAILED",
    "email.opened": "OPENED",
    "email.clicked": "CLICKED",
    "email.bounced": "BOUNCED",
    "email.complained": "COMPLAINED",
    "email.received": "REPLY_RECEIVED",
  } as Record<string, string>)[event.type];
  if (!type) return;

  const received = event.type === "email.received";
  const providerMessageId = event.data?.email_id || null;
  if (received && !providerMessageId) return; // nothing to dedupe on, as for a live lead
  const recipient = event.data?.to?.[0]?.toLowerCase().trim();
  const reply = received && providerMessageId ? await fetchReceivedEmailBody(mailbox, providerMessageId) : null;
  if (received && !reply) throw new Error("Could not retrieve the Resend reply body");

  const { prisma } = await import("@/lib/db");
  const payload = await resendFeedbackPayload(event.data, received ? event.data?.from : recipient, event.type);
  delete payload["recipient"]; // deleting the lead took the address off its events; don't write it back
  try {
    await prisma.$transaction(async (tx) => {
      await tx.emailEvent.create({
        data: { teamId, emailId: email.id, mailboxId: mailbox.id, campaignId: email.campaignId, type, provider: "RESEND", providerMessageId, payload },
      });
      if (event.type === "email.opened" && !email.openedAt) await tx.email.update({ where: { id: email.id }, data: { openedAt: new Date() } });
      if (event.type === "email.clicked" && !email.clickedAt) await tx.email.update({ where: { id: email.id }, data: { clickedAt: new Date() } });
      if (event.type === "email.bounced") {
        // Every bounce counts against the email; only a permanent one stops mail to the address.
        if (event.data?.bounce?.type === "Permanent") {
          await recordDetachedFeedback(tx, { teamId, emailId: email.id, trackingId: email.trackingId, kind: "bounce", source: "RESEND_WEBHOOK" });
        } else {
          await tx.email.update({ where: { id: email.id }, data: { bouncedAt: new Date(), status: "bounced" } });
        }
      }
      if (event.type === "email.complained" && recipient) {
        await tx.suppressionEntry.upsert({
          where: { teamId_email: { teamId, email: recipient } },
          create: { teamId, email: recipient, reason: "SPAM_COMPLAINT", source: "RESEND_WEBHOOK" },
          update: { reason: "SPAM_COMPLAINT", source: "RESEND_WEBHOOK" },
        });
      }
      if (reply) {
        await recordDetachedFeedback(tx, {
          teamId, emailId: email.id, trackingId: email.trackingId, kind: "reply", source: "RESEND_WEBHOOK",
          from: ((value: string) => value.match(/<([^>]+)>/)?.[1] ?? value)(reply.from || event.data?.from || ""), subject: event.data?.subject ?? "", body: reply.content,
        });
      }
    });
  } catch (error: any) {
    if (error?.code !== "P2002") throw error; // redelivery of an event already recorded
  }
  if (event.type === "email.bounced" || event.type === "email.complained") {
    const { requestMailboxReputationCheck } = await import("@/modules/overseer/mailboxReputation");
    await requestMailboxReputationCheck(teamId, mailbox.id);
  }
}

export async function POST(req: NextRequest) {
  const rawBody = await req.text();

  let event: ResendWebhookEvent;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const candidate = await resolveCandidateMailbox(event);
  if (!candidate) {
    return NextResponse.json({ ok: true, skipped: true });
  }
  const { email: found, mailbox } = candidate;
  const teamId = mailbox.teamId;

  // This mailbox's own webhook signing secret (pasted back from its own Resend dashboard) is
  // required to trust this payload. No secret on file means we never configured/verified this
  // tenant's webhook — do not act on unverified data, even though we now know who it "claims" to be for.
  const webhookSecret = await decryptCredential(mailbox.encryptedRefreshToken as any);
  if (!webhookSecret) {
    return NextResponse.json({ ok: true, skipped: true, reason: "no_webhook_secret_configured" });
  }

  const svixId = req.headers.get("svix-id");
  const svixTimestamp = req.headers.get("svix-timestamp");
  const svixSignature = req.headers.get("svix-signature");
  if (!svixId || !svixTimestamp || !svixSignature) {
    logWebhookRejected(req, "resend", "missing_signature", rawBody.length);
    return NextResponse.json({ error: "Missing Svix signature headers." }, { status: 400 });
  }
  const valid = verifySvixSignature({ secret: webhookSecret, svixId, svixTimestamp, svixSignature, rawBody });
  if (!valid) {
    logWebhookRejected(req, "resend", "invalid_signature", rawBody.length);
    return NextResponse.json({ error: "Invalid webhook signature." }, { status: 400 });
  }

  const { prisma } = await import("@/lib/db");
  const leadId = found.leadId;
  if (!leadId) {
    try {
      await recordResendForDeletedLead(event, found, teamId, mailbox);
    } catch (error) {
      return NextResponse.json({ error: internalErrorMessage(error, "Could not process the webhook event") }, { status: 500 });
    }
    return NextResponse.json({ ok: true, leadDeleted: true });
  }
  const email = { ...found, leadId };
  const advanceParams = { leadId: email.leadId, teamId, campaignId: email.campaignId, emailId: email.id };

  const recipient = event.type === "email.received" ? event.data?.from : event.data?.to?.[0];
  const payload = await resendFeedbackPayload(event.data, recipient, event.type);
  const checkMailboxReputation = async () => {
    const { requestMailboxReputationCheck } = await import("@/modules/overseer/mailboxReputation");
    await requestMailboxReputationCheck(teamId, mailbox.id);
  };
  const emailEventData = (type: string) => ({
    teamId,
    emailId: email.id,
    mailboxId: mailbox.id,
    leadId: email.leadId,
    campaignId: email.campaignId,
    type,
    provider: "RESEND",
    providerMessageId: event.data?.email_id || null,
    payload,
  });

  // EmailEvent is unique per (team, provider, provider message id, type), so a redelivery's
  // event insert is a duplicate; any other error fails the webhook and Resend retries it.
  const recordEmailEvent = (type: string) =>
    prisma.emailEvent.create({ data: emailEventData(type) }).catch((error: any) => {
      if (error?.code !== "P2002") throw error;
    });

  try {
    switch (event.type) {
      case "email.delivered":
        await recordEmailEvent("DELIVERED");
        break;
      case "email.delivery_delayed":
        await recordEmailEvent("DELIVERY_DELAYED");
        break;
      case "email.failed":
        await recordEmailEvent("DELIVERY_FAILED");
        break;
      case "email.opened": {
        // Webhook providers redeliver at-least-once. The updateMany guard makes the claim
        // atomic, so only the delivery that flips the flag proceeds (OPEN-107). The claim,
        // lead-stage advance and EmailEvent share one transaction: if a side effect fails,
        // the claim rolls back too, and Resend's retry can do the work.
        await prisma.$transaction(async (tx) => {
          const claimed = await tx.email.updateMany({ where: { id: email.id, openedAt: null }, data: { openedAt: new Date() } });
          if (claimed.count === 0) return;
          await advanceLeadAfterEmailOpened(tx, advanceParams);
          await tx.emailEvent.create({ data: emailEventData("OPENED") });
        });
        break;
      }
      case "email.clicked": {
        const clickedAt = clickTime(event);
        const claimed = await prisma.$transaction(async (tx) => {
          const result = await tx.email.updateMany({ where: { id: email.id, clickedAt: null }, data: { clickedAt } });
          if (result.count === 0) return false;
          await advanceLeadAfterEmailClicked(tx, advanceParams);
          await tx.emailEvent.create({ data: { ...emailEventData("CLICKED"), createdAt: clickedAt } });
          return true;
        });
        if (claimed || await replaceScannerClick(email, clickedAt)) await rescoreLead(email.leadId);
        break;
      }
      case "email.bounced": {
        await prisma.email.update({ where: { id: email.id }, data: { bouncedAt: new Date(), status: "bounced" } });
        // A permanent bounce means the address does not take mail: stop sending to it. A temporary one says nothing about the address.
        const bouncedTo = event.data?.to?.[0]?.toLowerCase().trim();
        if (event.data?.bounce?.type === "Permanent" && bouncedTo) {
          await prisma.suppressionEntry.upsert({
            where: { teamId_email: { teamId, email: bouncedTo } },
            create: { teamId, email: bouncedTo, reason: "BOUNCE", source: "RESEND_WEBHOOK", leadId: email.leadId },
            // Keep the first reason: an unsubscribe must never be relabelled as a bounce.
            update: {},
          });
          await prisma.lead.update({
            where: { id: email.leadId },
            data: { emailStatus: "INVALID", emailStatusSource: "BOUNCE", emailStatusCheckedAt: new Date() },
          }).catch((error: any) => {
            if (error?.code !== "P2025") throw error;
          });
        }
        if (event.data?.bounce?.type === "Permanent") {
          const { onLeadHumanAction } = await import("@/modules/inbox/replySubsequenceService");
          // Best-effort: the opt-out is already recorded and the follow-up worker re-checks suppression before every step,
          // so a failure to cancel the plan is reported instead of failing this request.
          try { await onLeadHumanAction(teamId, email.leadId, null, "hard_bounce"); } catch (error) { captureException(error); }
        }
        await recordEmailEvent("BOUNCED");
        if (event.data?.bounce?.type === "Permanent") await checkMailboxReputation();
        break;
      }
      case "email.complained": {
        const recipientEmail = event.data?.to?.[0]?.toLowerCase().trim();
        if (recipientEmail) {
          await prisma.suppressionEntry.upsert({
            where: { teamId_email: { teamId, email: recipientEmail } },
            create: { teamId, email: recipientEmail, reason: "SPAM_COMPLAINT", source: "RESEND_WEBHOOK", leadId: email.leadId },
            update: { reason: "SPAM_COMPLAINT", source: "RESEND_WEBHOOK", leadId: email.leadId },
          });
          // A lead deleted since the send is fine to skip; any other failure is retried.
          await prisma.lead.update({ where: { id: email.leadId }, data: { status: "OPT_OUT" } }).catch((error: any) => {
            if (error?.code !== "P2025") throw error;
          });
        }
        const { onLeadHumanAction } = await import("@/modules/inbox/replySubsequenceService");
        // Best-effort: the opt-out is already recorded and the follow-up worker re-checks suppression before every step,
        // so a failure to cancel the plan is reported instead of failing this request.
        try { await onLeadHumanAction(teamId, email.leadId, null, "spam_complaint"); } catch (error) { captureException(error); }
        // The team's other records of this address are the same person. Not caught: a failure answers 500 so the
        // complaint is delivered again, and every write here is safe to repeat.
        const others = recipientEmail
          ? (await prisma.lead.findMany({ where: { teamId, email: sameEmail(recipientEmail) }, select: { id: true } }))
              .map((row) => row.id).filter((id) => id !== email.leadId)
          : [];
        if (others.length) await prisma.lead.updateMany({ where: { teamId, id: { in: others } }, data: { status: "OPT_OUT" } });
        const { SequenceService } = await import("@/modules/email-campaigner/service/sequenceService");
        for (const id of [email.leadId, ...others]) {
          if (id) await SequenceService.stopEnrollmentsForLead(teamId, id, "EXIT_SUPPRESSED");
        }
        await recordEmailEvent("COMPLAINED");
        await checkMailboxReputation();
        break;
      }
      case "email.received": {
        // Each reply is its own inbound email, so dedupe on its id (the EmailEvent unique
        // key), not on the sent email's repliedAt: that let only a lead's first reply in.
        const inboundEmailId = event.data?.email_id;
        if (!inboundEmailId) {
          console.warn("[ResendWebhook] email.received without email_id; skipped");
          return NextResponse.json({ ok: true, skipped: true, reason: "missing_email_id" });
        }
        const existing = await prisma.emailEvent.findUnique({
          where: { teamId_provider_providerMessageId_type: { teamId, provider: "RESEND", providerMessageId: inboundEmailId, type: "REPLY_RECEIVED" } },
          select: { id: true },
        });
        if (existing) return NextResponse.json({ ok: true, duplicate: true });

        const body = await fetchReceivedEmailBody(mailbox, inboundEmailId);
        if (!body) {
          // Hold approved follow-ups as soon as the signed event proves a new reply exists.
          const { pauseReplySubsequence } = await import("@/modules/inbox/replySubsequenceService");
          await pauseReplySubsequence({ teamId, leadId: email.leadId }, "body_missing").catch(() => {
            console.error("[ResendWebhook] Could not pause follow-ups for an unreadable reply");
          });
          // Acknowledging or creating the event here would prevent a later delivery from recovering the body.
          return NextResponse.json({ error: "Could not retrieve the Resend reply body" }, { status: 500 });
        }

        // Same parity as the Gmail/IMAP reply paths: a Message row is what actually makes
        // the reply show up in the Inbox UI. The event goes first, so a redelivery fails on
        // the unique key before touching the lead.
        let inboundMessage;
        try {
          inboundMessage = await prisma.$transaction(async (tx) => {
            const emailEvent = await tx.emailEvent.create({ data: emailEventData("REPLY_RECEIVED") });
            await tx.email.updateMany({ where: { id: email.id, repliedAt: null }, data: { repliedAt: new Date(), status: "replied" } });
            await advanceLeadAfterReply(tx, advanceParams);
            return tx.message.create({
              data: {
                leadId: email.leadId,
                content: body.content || (body.quotedOnly ? event.data?.subject ?? "" : ""),
                direction: "INBOUND",
                platform: "EMAIL",
                sender: body.from || event.data?.from || "",
                status: "received",
                isRead: false,
                emailEventId: emailEvent.id,
              },
            });
          });
        } catch (error: any) {
          if (error?.code === "P2002") return NextResponse.json({ ok: true, duplicate: true });
          throw error;
        }

        const { onInboundReply } = await import("@/modules/inbox/inboundReplyNotifier");
        void onInboundReply(inboundMessage, { classify: Boolean(body.content) });
        await rescoreLead(email.leadId);
        break;
      }
      default:
        break;
    }
  } catch (error) {
    // A 500 makes Resend redeliver; nothing above is left half-written.
    return NextResponse.json({ error: internalErrorMessage(error, "Could not process the webhook event") }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
