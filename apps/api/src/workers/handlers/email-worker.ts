import { prisma } from "@/lib/db";
import { emailService } from "@/modules/email-campaigner";
import { jsonObject } from "@/modules/overseer/mailboxReputationHold";
import { aiService } from "@/lib/aiService";
import { campaignGoal } from "@/lib/ai/legacyDraftPrompt";
import { logger, logWorker } from "@/lib/logger";
import { JobQueue, type JobPayload } from "@/lib/queue";
import { advanceLeadAfterEmailSent } from "@/lib/crm/leadStageTransitions";
import { legacyCriticEnabled, reviewLegacyDraft } from "@/modules/email-campaigner/service/emailComposer";
import { legacyProvenance, type CopyProvenance } from "@/modules/email-campaigner/service/copyProvenance";
import { leadFacts, messageChecksOn } from "@/modules/email-campaigner/service/messageCheck";
import { KnowledgeOrchestrator } from "@/modules/knowledge/services/knowledgeOrchestrator";
import { SEND_INTERRUPTED, flagNeedsAttention, gateAiMessage, generateWithRetry, requeueApprovedMessage, resolveApprovedMessage, settleMessageApproval } from "@/modules/governance/messageApproval";
import { checkSendGate } from "@/modules/governance/lawfulBasis";
import { isMailboxQuotaWait, planRefusedSend } from "@/modules/email-campaigner/service/refusedSend";

/**
 * Email sending worker
 * Sends personalized email to a lead
 */
// Only a refusal the email service raised before it called any provider is safe to offer "Send again" for;
// one that came back after a provider attempt (a fallback hitting a hold) may follow a delivery.
const resendOpts = (result: unknown): [{ resendable: true }] | [] =>
    (result as { preDispatch?: boolean } | undefined)?.preDispatch === true ? [{ resendable: true }] : [];

export async function handleEmailSend(jobPayload: JobPayload, jobId?: string, claimVersion?: number) {
    const { sendStartedAt, ...payload } = jobPayload as JobPayload & { sendStartedAt?: string };
    const { leadId, campaignId, teamId } = payload;

    if (!leadId || !campaignId) {
        throw new Error("Missing leadId or campaignId in email job payload");
    }

    // Idempotency guard: if a prior attempt of this exact job already
    // recorded a sent Email (e.g. the provider send succeeded but a
    // post-send write below threw, causing a retry), skip re-sending
    // rather than emailing the lead a second time.
    if (jobId) {
        const alreadySent = await prisma.email.findFirst({ where: { idempotencyKey: jobId } });
        if (alreadySent) {
            logger.warn(`[Worker] Skipping duplicate send: email already recorded for job ${jobId}`, { leadId, campaignId });
            return { leadId, campaignId, sent: true, alreadySent: true };
        }
    }

    // Fetch lead and campaign
    const [lead, campaign] = await Promise.all([
        prisma.lead.findUnique({ where: { id: leadId } }),
        prisma.campaign.findUnique({ where: { id: campaignId }, include: { icp: true } }),
    ]);

    if (!lead) {
        throw new Error(`Lead ${leadId} not found`);
    }

    if (!campaign) {
        throw new Error(`Campaign ${campaignId} not found`);
    }

    // payload.teamId is caller-supplied (from whoever enqueued this job -
    // including the generic POST /api/jobs endpoint, which accepts arbitrary
    // leadId/campaignId with no ownership check of its own) - re-verify the
    // lead and campaign actually belong to that team before emailing the
    // lead or billing/crediting the campaign's team, matching the
    // enrichment-worker.ts defense-in-depth pattern.
    if (teamId && lead.teamId && lead.teamId !== teamId) {
        throw new Error(`Lead ${leadId} does not belong to team ${teamId}`);
    }
    if (teamId && campaign.teamId && campaign.teamId !== teamId) {
        throw new Error(`Campaign ${campaignId} does not belong to team ${teamId}`);
    }

    // An earlier attempt died while it was sending, and no sent email was saved.
    if (sendStartedAt) {
        await flagNeedsAttention({ teamId: campaign.teamId || teamId, leadId, channel: "EMAIL", reason: SEND_INTERRUPTED, requesterHint: campaign.ownerId, job: { jobType: "email_sending", jobPayload: payload } });
        return { leadId, campaignId, sent: false, held: "needs_attention" };
    }

    if (!lead.email) {
        logger.warn(`[Worker] Skipping email: Lead ${leadId} has no email address.`, { leadId, campaignId });
        return;
    }

    // DPDP send gate (team setting, off by default). Checked before any draft is written or paid for, and a
    // blocked lead is skipped here: emailService would refuse it too, but this worker would still mark it contacted.
    const gateTeamId = campaign.teamId || teamId;
    if (campaign.status === "paused" && typeof jsonObject(campaign.aiConfig)["reputationPauseMailboxId"] === "string") {
        return { deferredSendingReason: "MAILBOX_REPUTATION_HOLD" };
    }
    if (gateTeamId) {
        const gate = await checkSendGate({ leadId, teamId: gateTeamId, channel: "EMAIL" });
        if (!gate.allowed) {
            logger.warn(`[Worker] Not emailing lead ${leadId}: ${gate.reason}`, { leadId, campaignId });
            return { leadId, campaignId, sent: false, skipped: "no_lawful_basis", reason: gate.reason };
        }
    }

    // BATCH-mode campaigns generate drafts up front via the Anthropic Message
    // Batches API (apps/api/src/lib/ai/batchDraftService.ts) and attach the
    // result here instead of paying for a second live generation call.
    const precomputedDraft = (payload as any).precomputedDraft as { subject?: string; body?: string } | undefined;
    // Kept from an earlier attempt that had to wait, so the email is not written (and paid for) twice.
    const savedDraft = payload["savedDraft"] as { subject?: string; body?: string; copyProvenance?: CopyProvenance; signals?: string } | undefined;
    // Buyer signals the live writer was given: the critic and the check need them too, also for a draft that had to wait.
    let signals = savedDraft?.signals;
    const goal = campaignGoal(campaign);
    const resolvedTeamId = campaign.teamId || teamId;
    const approvedMessageId = typeof payload["approvedMessageId"] === "string" ? payload["approvedMessageId"] : undefined;
    let emailContent: { subject: string; body: string };
    let copyProvenance: CopyProvenance | undefined;
    if (approvedMessageId) {
        // A person approved this exact text; send it as approved, once.
        const approved = await resolveApprovedMessage(approvedMessageId, resolvedTeamId || "");
        if (approved.state !== "ready" || !approved.subject) {
            logger.warn(`[Worker] Not sending approved message ${approvedMessageId}: ${approved.state}`, { leadId, campaignId });
            return { leadId, campaignId, sent: false, skipped: approved.state };
        }
        emailContent = { subject: approved.subject, body: approved.body };
        copyProvenance = approved.copyProvenance;
    } else {
        let draft: { subject: string; body: string } | null;
        const isSaved = Boolean(savedDraft?.subject && savedDraft.body);
        if (savedDraft?.subject && savedDraft.body) {
            draft = { subject: savedDraft.subject, body: savedDraft.body };
        } else if (precomputedDraft?.subject && precomputedDraft?.body) {
            logWorker(leadId, "USING_PRECOMPUTED_AI_EMAIL", { campaignId, teamId });
            draft = { subject: precomputedDraft.subject, body: precomputedDraft.body };
        } else {
            logWorker(leadId, "GENERATING_AI_EMAIL", { campaignId, teamId });
            const knowledge = await new KnowledgeOrchestrator().getCampaignContext(campaignId, leadId);
            signals = knowledge;
            draft = await generateWithRetry(() => aiService.generateEmailDraft(
                lead,
                campaign.icp?.criteria ?? null,
                campaign.teamId || undefined,
                knowledge,
                goal
            ));
        }
        if (!draft) {
            await flagNeedsAttention({ teamId: resolvedTeamId, leadId, channel: "EMAIL", reason: "The email could not be written after 3 attempts.", requesterHint: campaign.ownerId, job: { jobType: "email_sending", jobPayload: payload } });
            return { leadId, campaignId, sent: false, held: "needs_attention" };
        }
        emailContent = draft;
        const batchDraft = Boolean(precomputedDraft?.subject && precomputedDraft?.body);
        copyProvenance = isSaved ? savedDraft?.copyProvenance : legacyProvenance(batchDraft);
        // With the team's message checks on, the critic reads every draft nobody read yet. Otherwise live drafts only: a
        // batch draft was written ahead of time and is sent as it was written.
        const checksOn = await messageChecksOn(resolvedTeamId || "");
        const read = copyProvenance?.critique === "passed" || copyProvenance?.critique === "corrected";
        if (checksOn ? !read : legacyCriticEnabled() && !batchDraft && !isSaved) {
            const review = await reviewLegacyDraft(lead, campaign.icp?.criteria ?? null, draft, resolvedTeamId || "", checksOn, signals, goal);
            emailContent = review.draft;
            copyProvenance = legacyProvenance(batchDraft, review);
        }

        const gate = await gateAiMessage({
            teamId: resolvedTeamId,
            leadId,
            channel: "EMAIL",
            jobType: "email_sending",
            jobPayload: payload,
            subject: emailContent.subject,
            body: emailContent.body,
            requesterHint: campaign.ownerId,
            copyProvenance,
            check: {
                name: lead.fullName,
                prospect: { ...leadFacts(lead), buyer_signals: signals, brief: goal },
                given: { lead, icp: campaign.icp?.criteria, signals, goal },
            },
        });
        if (!gate.send) {
            logger.info(`[Worker] Email to lead ${leadId} held: ${gate.held}`, { leadId, campaignId });
            return { leadId, campaignId, sent: false, held: gate.held };
        }
        copyProvenance = gate.copyProvenance ?? copyProvenance;
    }

    // An approved message is already claimed for one send.
    if (!approvedMessageId && jobId && claimVersion !== undefined) await JobQueue.markSendStarted({ jobId, version: claimVersion });

    // Send email via Email Service
    try {
    const metadata: { leadId?: string; campaignId?: string; teamId?: string; userId?: string; mailboxId?: string; idempotencyKey?: string; copyProvenance?: unknown } = { leadId, campaignId };
    if (resolvedTeamId) metadata.teamId = resolvedTeamId;
    if (campaign.ownerId) metadata.userId = campaign.ownerId;
    const senderMailboxId = jsonObject(campaign.aiConfig)["senderMailboxId"];
    if (typeof senderMailboxId === "string") metadata.mailboxId = senderMailboxId;
    if (copyProvenance) metadata.copyProvenance = copyProvenance;
    if (approvedMessageId) metadata.idempotencyKey = `approved_message_${approvedMessageId}`;
    else if (jobId) metadata.idempotencyKey = jobId;

    const result = await emailService.sendEmail(
        lead.email,
        emailContent.subject,
        emailContent.body,
        metadata
    );
    // An approved message was claimed for this send, so a deferred retry would skip it: hand it back to a person.
    if (result?.error === "POSTAL_ADDRESS_NOT_SET" && approvedMessageId && resolvedTeamId) {
        await settleMessageApproval(approvedMessageId, resolvedTeamId, "NEEDS_ATTENTION", "Add your business postal address in Settings > General, then send again.", ...resendOpts(result));
        return { leadId, campaignId, sent: false, held: "postal_address_missing" };
    }
    // Same for a domain still warming up: hand the claimed approval back instead of deferring it into a silent skip.
    if ((result as { warmupHold?: boolean } | undefined)?.warmupHold && approvedMessageId && resolvedTeamId) {
        await settleMessageApproval(approvedMessageId, resolvedTeamId, "NEEDS_ATTENTION", "This sending domain is still warming up. Send again once warm-up is done.", ...resendOpts(result));
        return { leadId, campaignId, sent: false, held: "domain_warming_up" };
    }
    // A throttle or daily cap refused before any send waits for the mailbox; the generic branch below requeues it.
    const quotaRetry = !!approvedMessageId && !!resolvedTeamId && resendOpts(result).length > 0 && isMailboxQuotaWait(result?.error);
    const onHold = !quotaRetry && (result?.error === "MAILBOX_REPUTATION_HOLD" || result?.error === "TEAM_SENDING_HOLD" || result?.error === "GROWTH_CAP" || result?.error === "POSTAL_ADDRESS_NOT_SET");
    if (onHold && approvedMessageId && resolvedTeamId) {
        await settleMessageApproval(approvedMessageId, resolvedTeamId, "NEEDS_ATTENTION", `The email was not sent (${result.error}). Send it again once the hold clears.`, ...resendOpts(result));
        return { leadId, campaignId, sent: false, held: "send_failed" };
    }
    if (onHold) {
        const plan = planRefusedSend(result.error);
        return {
            deferredSendingReason: result.error,
            // The day's quota is used up, so checking again in half an hour cannot help.
            ...(result.error === "GROWTH_CAP" && plan.kind === "wait" ? { deferUntil: plan.until } : {}),
            deferPayload: { ...payload, savedDraft: { ...emailContent, copyProvenance, signals } },
        };
    }
    if (result?.error === "ACCOUNT_REPLY_COOLDOWN" && result.retryAt) {
        if (approvedMessageId && resolvedTeamId) {
            await settleMessageApproval(approvedMessageId, resolvedTeamId, "NEEDS_ATTENTION", "Another contact at this account replied recently. Review after the account cooldown.", ...resendOpts(result));
        } else if (resolvedTeamId) {
            await JobQueue.enqueue("email_sending", { ...payload, savedDraft: { ...emailContent, copyProvenance, signals } }, { teamId: resolvedTeamId, processAt: result.retryAt,
                idempotencyKey: `email_sending_account_hold_${leadId}_${campaignId}_${result.retryAt.getTime()}` });
        }
        return { leadId, campaignId, sent: false, held: "account_reply_cooldown", retryAt: result.retryAt };
    }
    // Any other refusal: nothing was sent, so none of the bookkeeping below may run.
    if (result?.success === false) {
        if (approvedMessageId && resolvedTeamId) {
            // A throttle or daily limit passes by itself: queue the approved message for then, so a bulk
            // approval through one mailbox does not strand every message after the first.
            const wait = resendOpts(result).length && isMailboxQuotaWait(result.error) ? planRefusedSend(result.error) : null;
            if (wait?.kind === "wait" && await requeueApprovedMessage(approvedMessageId, resolvedTeamId, wait.until, "email_sending", { ...payload, approvedMessageId })) {
                return { leadId, campaignId, sent: false, held: "send_rescheduled", retryAt: wait.until };
            }
            const why = resendOpts(result).length ? `The email was not sent (${result.error}). Send it again when ready.` : "The provider did not confirm this email. It may have been sent, so check before you send another.";
            await settleMessageApproval(approvedMessageId, resolvedTeamId, "NEEDS_ATTENTION", why, ...resendOpts(result));
            return { leadId, campaignId, sent: false, held: "send_failed" };
        }
        const plan = planRefusedSend(result.error);
        if (plan.kind === "wait") {
            return { deferredSendingReason: "SEND_WAIT", deferUntil: plan.until, deferPayload: { ...payload, savedDraft: { ...emailContent, copyProvenance, signals } } };
        }
        if (plan.kind === "skip") return { leadId, campaignId, sent: false, skipped: result.error };
        await flagNeedsAttention({ teamId: resolvedTeamId, leadId, channel: "EMAIL", reason: `The email was not confirmed as sent (${result.error}). Check before sending it again.`, requesterHint: campaign.ownerId, job: { jobType: "email_sending", jobPayload: payload } });
        return { leadId, campaignId, sent: false, held: "needs_attention" };
    }
    if (approvedMessageId && resolvedTeamId) {
        await settleMessageApproval(approvedMessageId, resolvedTeamId, "SENT", undefined);
    }

        // The send itself has already happened at this point - a failure in
        // any of the following bookkeeping writes must not throw (which would
        // fail the job and trigger a retry that re-sends the email). Each is
        // independently best-effort.
        try {
            // Advance lead status/pipelineState (CONTACTED / COLD->WARM), matching
            // the uppercase status values the dashboard funnel query counts on.
            await advanceLeadAfterEmailSent(prisma, { leadId, teamId: resolvedTeamId, campaignId });
        } catch (postSendError) {
            logger.error(`[Worker] Failed to advance lead stage after send`, { leadId, campaignId, postSendError });
        }

        try {
            // Update campaign completed count
            await prisma.campaign.update({
                where: { id: campaignId },
                data: { completedCount: { increment: 1 } },
            });
        } catch (postSendError) {
            logger.error(`[Worker] Failed to increment campaign completedCount after send`, { leadId, campaignId, postSendError });
        }

        try {
            // Log activity
            await prisma.activity.create({
                data: {
                    type: "email_sent",
                    meta: {
                        leadId,
                        campaignId,
                        subject: emailContent.subject,
                        providerId: result.providerId,
                    },
                },
            });
        } catch (postSendError) {
            logger.error(`[Worker] Failed to log activity after send`, { leadId, campaignId, postSendError });
        }

        logger.info(`[Worker] Sent email to lead ${leadId}`, { leadId, campaignId });

        return {
            leadId,
            sent: true,
            result,
        };
    } catch (error) {
        const errorMessage = error instanceof Error ? error.message : "Unknown error";
        logger.error(`[Worker] Failed to send email to lead ${leadId}`, { leadId, campaignId, error: errorMessage });
        if (approvedMessageId && resolvedTeamId) {
            // The approval was claimed for this send, so a retry would skip it; flag it for a person instead.
            await settleMessageApproval(approvedMessageId, resolvedTeamId, "NEEDS_ATTENTION", "Sending the approved email failed.").catch(() => {});
        }
        throw error;
    }
}
