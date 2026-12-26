import { runLinkedInAction } from "@/linkedin/puppeteerRunner";
import { JobQueue, NonRetryableJobError, type JobClaim, type JobPayload } from "@/lib/queue";
import { createLinkedInTask } from "@/lib/linkedinTask";
import { SequenceService, SequenceStep } from "@/lib/sequenceService";
import { prisma } from "@/lib/db";
import { aiService } from "@/lib/aiService";
import { buildNodeASystemPrompt, composeNodeA, type NodeAInput } from "@/modules/email-campaigner/service/emailComposer";
import { composeWithResearch } from "@/modules/email-campaigner/research/composeResearched";
import { buildAudienceContext } from "@/modules/email-campaigner/service/audienceContext";
import { linkedinProvenance, type CopyProvenance } from "@/modules/email-campaigner/service/copyProvenance";
import { buildFollowUpPrompt } from "@/lib/ai/linkedinDraftPrompt";
import { loadLeadConversation } from "@/lib/ai/leadConversation";
import { fitLinkedinText } from "@/lib/ai/linkedinLength";
import { linkedinCriticEnabled, reviewLinkedinDraft } from "@/modules/email-campaigner/service/linkedinCritic";
import { resolveMessageTokens } from "@/modules/email-campaigner/service/messageTokens";
import { hasPlaceholder, holdReason, leadFacts, messageChecksOn, nodeAFacts, type Facts } from "@/modules/email-campaigner/service/messageCheck";
import { emailService } from "@/modules/email-campaigner";
import { planRefusedSend } from "@/modules/email-campaigner/service/refusedSend";
import { isBlockedOnChannel, optedOutStatuses } from "@/lib/leadOptOut";
import { LEAD_STATUS_PRIORITY } from "@/lib/crm/leadStageTransitions";
import { flagInterruptedSend, flagNeedsAttention, gateAiMessage, generateWithRetry, resolveApprovedMessage, settleMessageApproval } from "@/modules/governance/messageApproval";

// ENGAGED and everything after it in the status order, plus the settled statuses outside that order
// (the same ones extension capture keeps: converted, follow-up needed, engaged or contacted on several channels).
const ADVANCED_LEAD_STATUSES = [
    ...Object.keys(LEAD_STATUS_PRIORITY).filter((status) => LEAD_STATUS_PRIORITY[status]! >= LEAD_STATUS_PRIORITY["ENGAGED"]!),
    "CONVERTED", "FOLLOW_UP_NEEDED", "MULTI_CHANNEL_ENGAGED", "MULTI_CHANNEL_CONTACTED",
];

// Read again right before a LinkedIn send: writing the message can take a while, and the person may opt out meanwhile.
// An approval already claimed for this send is handed back to a person, since the early return skips the settle below.
async function optedOutBeforeSend(leadId: string, claim?: { id: string; teamId: string }) {
    const current = await prisma.lead.findUnique({ where: { id: leadId }, select: { status: true } });
    if (!current || !isBlockedOnChannel(current.status, "SOCIAL")) return false;
    if (claim) await settleMessageApproval(claim.id, claim.teamId, "NEEDS_ATTENTION", "The lead opted out before the message was sent.").catch(() => {});
    return true;
}

function toRecord(value: unknown): Record<string, unknown> {
    return typeof value === "object" && value !== null ? value as Record<string, unknown> : {};
}

function resolveEmailStyle(campaign: any) {
    const campaignConfig = toRecord(campaign?.aiConfig);
    const teamConfig = toRecord(campaign?.team?.aiConfig);

    return {
        tone: (campaignConfig.tone ?? teamConfig.tone) as string | undefined,
        voice: (campaignConfig.voice ?? teamConfig.voice) as string | undefined,
        formulation: (campaignConfig.formulation ?? teamConfig.formulation) as string | undefined,
        greeting_style: (campaignConfig.greetingStyle ?? teamConfig.greetingStyle) as string | undefined,
        sign_off: (campaignConfig.signOff ?? teamConfig.signOff) as string | undefined,
        cta_style: (campaignConfig.ctaStyle ?? teamConfig.ctaStyle) as string | undefined,
        constraints: (campaignConfig.constraints ?? teamConfig.constraints) as string | undefined,
    };
}

export async function handleSequenceAction(jobPayload: JobPayload, claim?: JobClaim) {
    const { sendStartedAt, ...payload } = jobPayload as JobPayload & { sendStartedAt?: string };
    const leadId = payload['leadId'];
    const url = payload['url'];
    const action = payload['action'];
    const payloadTeamId = typeof payload['teamId'] === "string" ? payload['teamId'] : undefined;
    const variantId = typeof payload['variantId'] === "string" ? payload['variantId'] : undefined;

    const requiresUrl = action !== "EMAIL";
    if (!leadId || !action || (requiresUrl && !url)) {
        throw new Error("Missing required payload for SEQUENCE_ACTION");
    }

    console.log(`Executing sequence action ${action} for lead ${leadId}`);

    let result;
    // Forwarded to the next scheduled step so a chain that started with a
    // verified teamId (or resolved one from the lead's own campaign) stays
    // checkable at every hop, instead of only the directly-enqueued action.
    let resolvedTeamId = payloadTeamId;

    // Set once a person's approval of this exact message has been claimed for sending, so the
    // outcome can be written back to it.
    const approvedMessageId = typeof payload["approvedMessageId"] === "string" ? payload["approvedMessageId"] : undefined;
    let approvedClaim: { id: string; teamId: string } | undefined;
    const savedDraft = payload["savedDraft"] as { subject?: string; body?: string; copyProvenance?: CopyProvenance; facts?: Facts } | undefined;
    // The LinkedIn text this run sent, kept so it can be recorded once the send succeeds.
    let linkedinSent: { content: string; provenance?: CopyProvenance } | undefined;

    try {
    switch (action as SequenceStep) {
        case "VISIT": {
            const visitLead = leadId ? await prisma.lead.findUnique({
                where: { id: leadId },
                select: { teamId: true, campaign: { select: { teamId: true } } }
            }) : null;
            // Check the lead's own teamId column, not just via the nullable
            // campaign relation - campaignId is optional (e.g. leads captured
            // via the browser extension have none), so campaign?.teamId alone
            // silently skips this check for a large class of leads (OPEN-231).
            const visitLeadTeamId = visitLead?.teamId ?? visitLead?.campaign?.teamId;
            if (payloadTeamId && visitLeadTeamId && visitLeadTeamId !== payloadTeamId) {
                throw new Error(`Lead ${leadId} does not belong to team ${payloadTeamId}`);
            }
            resolvedTeamId = payloadTeamId || visitLeadTeamId;

            // Just go to the URL
            result = await runLinkedInAction({
                action: "scrape", // Reusing scrape to visit
                profileUrl: url
            }).catch((error: Error) => ({ ok: false, error: error.message }));
            break;
        }

        case "CONNECT":
            // Generate smart message based on lead context
            const connectLead = leadId ? await prisma.lead.findUnique({
                where: { id: leadId },
                select: { fullName: true, enrichedData: true, jobTitle: true, company: true, location: true, teamId: true, status: true, campaign: { select: { teamId: true, ownerId: true } } }
            }) : null;
            // The step may have waited in the queue since the person opted out.
            if (connectLead && isBlockedOnChannel(connectLead.status, "SOCIAL")) return { ok: false, skipped: "do_not_contact" };
            // payload.teamId is caller-supplied (from the enqueuing route), not
            // derived from the lead itself - re-verify it matches the lead's own
            // team before using its data, same as enrichment-worker.ts. Checks
            // the lead's own teamId column first, not just the nullable
            // campaign relation (OPEN-231 - campaign-less leads bypassed this).
            const connectLeadTeamId = connectLead?.teamId ?? connectLead?.campaign?.teamId;
            if (payloadTeamId && connectLeadTeamId && connectLeadTeamId !== payloadTeamId) {
                throw new Error(`Lead ${leadId} does not belong to team ${payloadTeamId}`);
            }
            const connectTeamId = payloadTeamId || connectLeadTeamId;
            resolvedTeamId = connectTeamId;
            const connectContext = connectLead?.enrichedData ? JSON.stringify(connectLead.enrichedData) : `Connect with lead at ${url}`;
            let message: string | null;
            if (approvedMessageId) {
                const approved = await resolveApprovedMessage(approvedMessageId, connectTeamId || "");
                if (approved.state !== "ready") return { ok: false, skipped: approved.state };
                approvedClaim = { id: approvedMessageId, teamId: connectTeamId || "" };
                message = approved.body;
                linkedinSent = { content: message, provenance: approved.copyProvenance };
            } else {
                message = await generateWithRetry(() => aiService.generateConnectionMessage(connectContext, connectTeamId));
                if (!message) {
                    await flagNeedsAttention({ teamId: connectTeamId, leadId, channel: "CONNECT", reason: "The connection message could not be written after 3 attempts.", requesterHint: connectLead?.campaign?.ownerId, job: { jobType: "SEQUENCE_ACTION", jobPayload: payload } });
                    return { ok: false, held: "needs_attention" };
                }
                let connectProvenance = linkedinProvenance("connect");
                // Trimmed before the critic too, so a "passed" review covers the text that is sent.
                message = fitLinkedinText(message, "connect");
                const connectChecksOn = await messageChecksOn(connectTeamId || "");
                if (connectChecksOn || linkedinCriticEnabled()) {
                    const review = await reviewLinkedinDraft("connect", connectContext, message, connectTeamId || "", connectChecksOn, connectLead?.fullName);
                    message = review.text;
                    connectProvenance = linkedinProvenance("connect", review);
                }
                message = fitLinkedinText(message, "connect");
                const gate = await gateAiMessage({
                    teamId: connectTeamId, leadId, channel: "CONNECT", jobType: "SEQUENCE_ACTION", jobPayload: payload,
                    body: message, requesterHint: connectLead?.campaign?.ownerId, copyProvenance: connectProvenance,
                    check: { name: connectLead?.fullName, prospect: leadFacts(connectLead ?? {}), given: connectContext },
                });
                if (!gate.send) return { ok: false, held: gate.held };
                linkedinSent = { content: message, provenance: gate.copyProvenance ?? connectProvenance };
            }

            if (await optedOutBeforeSend(leadId, approvedClaim)) return { ok: false, skipped: "do_not_contact" };
            // Connect with note
            result = await runLinkedInAction({
                action: "INMAIL",
                profileUrl: url,
                message: message
            });
            break;

        case "MESSAGE":
            // Follow up message - Personalized via lead context
            const followUpLead = leadId ? await prisma.lead.findUnique({
                where: { id: leadId },
                select: { fullName: true, enrichedData: true, jobTitle: true, company: true, location: true, teamId: true, status: true, campaign: { select: { teamId: true, ownerId: true } } }
            }) : null;
            if (followUpLead && isBlockedOnChannel(followUpLead.status, "SOCIAL")) return { ok: false, skipped: "do_not_contact" };
            const followUpLeadTeamId = followUpLead?.teamId ?? followUpLead?.campaign?.teamId;
            if (payloadTeamId && followUpLeadTeamId && followUpLeadTeamId !== payloadTeamId) {
                throw new Error(`Lead ${leadId} does not belong to team ${payloadTeamId}`);
            }
            const followUpTeamId = payloadTeamId || followUpLeadTeamId;
            resolvedTeamId = followUpTeamId;
            const followUpContext = followUpLead?.enrichedData ? JSON.stringify(followUpLead.enrichedData) : `Follow up with lead at ${url}`;
            let followUpMessage: string | null;
            if (approvedMessageId) {
                const approved = await resolveApprovedMessage(approvedMessageId, followUpTeamId || "");
                if (approved.state !== "ready") return { ok: false, skipped: approved.state };
                approvedClaim = { id: approvedMessageId, teamId: followUpTeamId || "" };
                followUpMessage = approved.body;
                linkedinSent = { content: followUpMessage, provenance: approved.copyProvenance };
            } else {
                // The lead's team was checked above; the history is read only for that lead.
                const followUpHistory = followUpLead && leadId ? await loadLeadConversation(leadId) : "";
                followUpMessage = await generateWithRetry(() => aiService.askAI(
                    buildFollowUpPrompt(followUpContext, followUpHistory),
                    followUpTeamId,
                    { surface: "HELPER", taskType: "LINKEDIN_FOLLOW_UP", teamVoice: "copy" }
                ));
                if (!followUpMessage) {
                    await flagNeedsAttention({ teamId: followUpTeamId, leadId, channel: "MESSAGE", reason: "The follow-up message could not be written after 3 attempts.", requesterHint: followUpLead?.campaign?.ownerId, job: { jobType: "SEQUENCE_ACTION", jobPayload: payload } });
                    return { ok: false, held: "needs_attention" };
                }
                let followUpProvenance = linkedinProvenance("followUp");
                // Trimmed before the critic too, so a "passed" review covers the text that is sent.
                followUpMessage = fitLinkedinText(followUpMessage, "followUp");
                // What the writer was given: the earlier messages first, because a long profile is clipped for the critic.
                const followUpGiven = [followUpHistory, followUpContext].filter(Boolean).join("\n");
                const followUpChecksOn = await messageChecksOn(followUpTeamId || "");
                if (followUpChecksOn || linkedinCriticEnabled()) {
                    const review = await reviewLinkedinDraft("followUp", followUpGiven, followUpMessage, followUpTeamId || "", followUpChecksOn, followUpLead?.fullName);
                    followUpMessage = review.text;
                    followUpProvenance = linkedinProvenance("followUp", review);
                }
                followUpMessage = fitLinkedinText(followUpMessage, "followUp");
                const gate = await gateAiMessage({
                    teamId: followUpTeamId, leadId, channel: "MESSAGE", jobType: "SEQUENCE_ACTION", jobPayload: payload,
                    body: followUpMessage, requesterHint: followUpLead?.campaign?.ownerId, copyProvenance: followUpProvenance,
                    check: { name: followUpLead?.fullName, prospect: { ...leadFacts(followUpLead ?? {}), conversation: followUpHistory }, given: followUpGiven },
                });
                if (!gate.send) return { ok: false, held: gate.held };
                linkedinSent = { content: followUpMessage, provenance: gate.copyProvenance ?? followUpProvenance };
            }

            if (await optedOutBeforeSend(leadId, approvedClaim)) return { ok: false, skipped: "do_not_contact" };
            result = await runLinkedInAction({
                action: "INMAIL",
                profileUrl: url,
                message: followUpMessage
            });
            break;

        case "EMAIL":
            // Send email
            // We need to fetch the lead's email from DB first
            const lead = await prisma.lead.findUnique({
                where: { id: leadId },
                include: { campaign: { include: { team: true, icp: true } } }
            });

            const emailLeadTeamId = lead?.teamId ?? lead?.campaign?.teamId;
            if (payloadTeamId && emailLeadTeamId && emailLeadTeamId !== payloadTeamId) {
                throw new Error(`Lead ${leadId} does not belong to team ${payloadTeamId}`);
            }

            // An earlier attempt died while it was sending, or right after.
            if (sendStartedAt && claim) {
                if (await prisma.email.findFirst({ where: { idempotencyKey: claim.jobId }, select: { id: true } })) {
                    result = { ok: true, alreadySent: true };
                    break;
                }
                await flagInterruptedSend(claim.jobId, { teamId: emailLeadTeamId, leadId, requesterHint: lead?.campaign?.ownerId, job: { jobType: "SEQUENCE_ACTION", jobPayload: payload } });
                return { ok: false, held: "needs_attention" };
            }

            if (lead && lead.email && lead.campaign) {
                const campaign = lead.campaign;
                const netjanaIntel = typeof lead.enrichedData === "object" && lead.enrichedData !== null
                    ? (lead.enrichedData as any)["netjana"]
                    : null;
                const trustedNetjanaIntel = netjanaIntel
                    && netjanaIntel.signatureVerified
                    && netjanaIntel.matchConfidence !== "NONE"
                    ? netjanaIntel
                    : null;
                const automationReadyNetjanaIntel = trustedNetjanaIntel?.safeForAutomation
                    ? trustedNetjanaIntel
                    : null;

                let emailSubject = "";
                let emailBody = "";
                let sentVariantId: string | undefined;
                // Set only for copy the AI wrote; an operator's variant text carries none.
                let copyProvenance: CopyProvenance | undefined;
                // What that copy was written from, for the check; kept with a draft that has to wait.
                let facts = savedDraft?.facts;
                const emailApprovalTeamId = emailLeadTeamId || campaign.teamId || undefined;

                const variant = variantId
                    ? await prisma.campaignVariant.findFirst({ where: { id: variantId, campaignId: campaign.id } })
                    : null;
                sentVariantId = variant?.id;

                if (approvedMessageId) {
                    // A person approved this exact text; send it as approved, once.
                    const approved = await resolveApprovedMessage(approvedMessageId, emailApprovalTeamId || "");
                    if (approved.state !== "ready" || !approved.subject) return { ok: false, skipped: approved.state };
                    approvedClaim = { id: approvedMessageId, teamId: emailApprovalTeamId || "" };
                    emailSubject = approved.subject;
                    emailBody = approved.body;
                    copyProvenance = approved.copyProvenance;
                } else if (variant) {
                    // The selected A/B variant's own template IS the drafted content -
                    // composeNodeA would silently overwrite the operator's chosen copy.
                    // Merge fields such as {{firstName}} are filled in as in a sequence step. One that has no value
                    // for this lead, or is mistyped, would show as typed, so the email waits for a person instead.
                    const subjectTokens = resolveMessageTokens(variant.subject, lead);
                    const bodyTokens = resolveMessageTokens(variant.body, lead, { html: true });
                    const unfilled = new Map<string, string>();
                    for (const m of [...subjectTokens.missing, ...bodyTokens.missing]) unfilled.set(m.token, m.advice);
                    if (unfilled.size > 0) {
                        await flagNeedsAttention({ teamId: emailApprovalTeamId, leadId, channel: "EMAIL", reason: `This A/B version has merge fields that cannot be filled for this lead. ${[...unfilled.values()].join(" ")}`, requesterHint: campaign.ownerId, job: { jobType: "SEQUENCE_ACTION", jobPayload: payload } });
                        return { ok: false, held: "needs_attention" };
                    }
                    emailSubject = subjectTokens.text;
                    emailBody = bodyTokens.text;
                    // A person wrote it, so the AI checks do not apply; versions are sent as written, so a placeholder would show.
                    if (hasPlaceholder(`${emailSubject}\n${emailBody}`) && await messageChecksOn(emailApprovalTeamId || "")) {
                        const gate = await gateAiMessage({
                            teamId: emailApprovalTeamId, leadId, channel: "EMAIL", jobType: "SEQUENCE_ACTION", jobPayload: payload,
                            subject: emailSubject, body: emailBody, requesterHint: campaign.ownerId,
                            holdForReview: `Held before sending: ${holdReason({ v: 1, verdict: "HOLD", reasons: ["PLACEHOLDER"] })}`,
                        });
                        if (!gate.send) return { ok: false, held: gate.held };
                    }
                } else if (savedDraft?.subject && savedDraft.body) {
                    // Written by an earlier attempt that had to wait to send. Gated again: approval may be on by now.
                    const gate = await gateAiMessage({
                        teamId: emailApprovalTeamId, leadId, channel: "EMAIL", jobType: "SEQUENCE_ACTION", jobPayload: payload,
                        subject: savedDraft.subject, body: savedDraft.body, requesterHint: campaign.ownerId,
                        ...(savedDraft.copyProvenance ? { copyProvenance: savedDraft.copyProvenance } : {}),
                        check: { name: lead.fullName, prospect: { ...leadFacts(lead), ...facts } },
                    });
                    if (!gate.send) return { ok: false, held: gate.held };
                    emailSubject = savedDraft.subject;
                    emailBody = savedDraft.body;
                    copyProvenance = gate.copyProvenance ?? savedDraft.copyProvenance;
                } else {
                    const style = resolveEmailStyle(campaign);
                    // 1. Prepare Node A Input
                    const nodeAInput = {
                        prospect_name: lead.fullName || "Prospect",
                        prospect_title: lead.jobTitle || "Professional",
                        prospect_company: lead.company || trustedNetjanaIntel?.companyName || "Your Company",
                        pain_context: automationReadyNetjanaIntel?.whatTheyNeed || (campaign.aiConfig as any)?.painContext || "Improving sales efficiency",
                        outreach_timing: url ? "Post-LinkedIn interaction" : "First contact",
                        avoid_topics: (campaign.aiConfig as any)?.avoidTopics || [],
                        hypothesis: automationReadyNetjanaIntel?.whyNow || (campaign.aiConfig as any)?.hypothesis || "Your team is looking for automation",
                        signal_type: automationReadyNetjanaIntel ? "Verified Netjana Buyer Intent" : url ? "LinkedIn Activity" : "None on file",
                        // No url means no LinkedIn step ran, so the writer must not be told of a visit.
                        extracted_signal: automationReadyNetjanaIntel?.whyNow || automationReadyNetjanaIntel?.whatTheyNeed || (url ? `Recent profile visit at ${url}` : "No recent signal on file"),
                        sender_name: campaign.team?.name || "CraftMyFunnel Team",
                        sender_email: "contact.us@craftmyfunnel.live",
                        tone: style.tone,
                        voice: style.voice,
                        formulation: style.formulation,
                        greeting_style: style.greeting_style,
                        sign_off: style.sign_off,
                        cta_style: style.cta_style,
                        constraints: style.constraints,
                        audience_context: buildAudienceContext({ icp: lead.campaign?.icp, lead }),
                    };

                    // 2. Compose via Autonomous Knowledge Engine
                    const checksOn = await messageChecksOn(emailApprovalTeamId || "");
                    // The input the draft was written from: research changes it, and the composer adds to it.
                    let written: NodeAInput = nodeAInput;
                    const compose = (input: NodeAInput) => {
                        written = input;
                        return generateWithRetry(() => composeNodeA(input, campaign.teamId || "", campaign.id, lead.id, checksOn));
                    };
                    // Optional company research (campaign switch + COMPANY_RESEARCH=on); null means off.
                    const researched = await composeWithResearch({ campaign, lead, teamId: emailApprovalTeamId || "", input: nodeAInput, compose });
                    if (researched?.hold) {
                        await flagNeedsAttention({ teamId: emailApprovalTeamId, leadId, channel: "EMAIL", reason: researched.hold, requesterHint: campaign.ownerId, job: { jobType: "SEQUENCE_ACTION", jobPayload: payload } });
                        return { ok: false, held: "needs_attention" };
                    }
                    const draft = researched ? researched.draft : await compose(nodeAInput);
                    if (!draft) {
                        // No stand-in copy: a generic "Checking in" email says nothing and was never reviewed.
                        await flagNeedsAttention({ teamId: emailApprovalTeamId, leadId, channel: "EMAIL", reason: "The email could not be written after 3 attempts.", requesterHint: campaign.ownerId, job: { jobType: "SEQUENCE_ACTION", jobPayload: payload } });
                        return { ok: false, held: "needs_attention" };
                    }

                    facts = nodeAFacts(written);
                    const gate = await gateAiMessage({
                        teamId: emailApprovalTeamId, leadId, channel: "EMAIL", jobType: "SEQUENCE_ACTION", jobPayload: payload,
                        subject: draft.subject, body: draft.body, requesterHint: campaign.ownerId,
                        protectedTexts: [buildNodeASystemPrompt(nodeAInput)],
                        ...(draft.ungrounded?.length ? { holdForReview: "AI-written email states a number, link or address that is not in the lead or campaign data. Check it before sending." } : {}),
                        ...(draft.provenance ? { copyProvenance: draft.provenance } : {}),
                        check: { name: lead.fullName, prospect: { ...leadFacts(lead), ...facts }, given: written },
                    });
                    if (!gate.send) return { ok: false, held: gate.held };

                    emailSubject = draft.subject;
                    emailBody = draft.body;
                    copyProvenance = gate.copyProvenance ?? draft.provenance;
                }

                // An approved message is already claimed for one send.
                if (!approvedMessageId && claim) await JobQueue.markSendStarted(claim);

                result = await emailService.sendEmail(lead.email, emailSubject, emailBody, {
                    teamId: lead.campaign.teamId || undefined,
                    campaignId: lead.campaignId || undefined,
                    leadId: lead.id,
                    variantId: sentVariantId || undefined,
                    ...(copyProvenance ? { copyProvenance } : {}),
                    ...(approvedMessageId ? { idempotencyKey: `approved_message_${approvedMessageId}` } : claim ? { idempotencyKey: claim.jobId } : {}),
                });

                // No postal address yet (team flag on): wait and retry instead of failing. An approved message
                // stays with its approval (NEEDS_ATTENTION below) because a retry would skip the claimed approval.
                if ((result as any)?.error === "POSTAL_ADDRESS_NOT_SET" && !approvedClaim) return { deferredSendingReason: "POSTAL_ADDRESS_NOT_SET", deferPayload: { ...payload, savedDraft: sentVariantId ? undefined : { subject: emailSubject, body: emailBody, copyProvenance, facts } } };

                // Refused: wait and send later, or ask a person. An approved message stays with its approval
                // (NEEDS_ATTENTION below).
                if ((result as { success?: boolean; error?: string } | undefined)?.success === false && !approvedClaim) {
                    const refused = result as { error?: string; retryAt?: Date };
                    const plan = planRefusedSend(refused.error, refused.retryAt);
                    if (plan.kind === "wait") {
                        return { deferredSendingReason: "SEND_WAIT", deferUntil: plan.until, deferPayload: { ...payload, savedDraft: sentVariantId ? undefined : { subject: emailSubject, body: emailBody, copyProvenance, facts } } };
                    }
                    if (plan.kind === "review") {
                        await flagNeedsAttention({ teamId: emailApprovalTeamId, leadId, channel: "EMAIL", reason: `The email was not confirmed as sent (${refused.error}). Check before sending it again.`, requesterHint: campaign.ownerId, job: { jobType: "SEQUENCE_ACTION", jobPayload: payload } });
                    }
                }

                const emailSendSucceeded = result && ((result as any).ok || (result as any).success);
                if (emailSendSucceeded && sentVariantId) {
                    await prisma.campaignVariant.update({
                        where: { id: sentVariantId },
                        data: { sentCount: { increment: 1 } }
                    }).catch(e => console.error("Failed to increment variant sentCount", e));
                }
            } else {
                console.log(`No email found for lead ${leadId}, skipping email step.`);
                result = { ok: true, skipped: true };
            }
            break;
    }
    // LinkedIn has no sender on the server, so a person gets the text as a task. Nothing went out: the lead's status and
    // conversation stay as they are, and the steps after it are theirs too.
    if (linkedinSent && !result?.ok) {
        const lead = await prisma.lead.findUnique({ where: { id: leadId }, select: { fullName: true, campaign: { select: { ownerId: true } } } });
        const { manualStepAssignee } = await import("@/modules/email-campaigner/service/sequenceService");
        const userId = resolvedTeamId && await manualStepAssignee(resolvedTeamId, lead?.campaign?.ownerId);
        if (!resolvedTeamId || !userId) throw new NonRetryableJobError("The team has nobody to give the LinkedIn message to.");
        await createLinkedInTask({
            id: claim?.jobId, teamId: resolvedTeamId, userId, lead: { id: leadId, fullName: lead?.fullName ?? null },
            profileUrl: url, action: action as "CONNECT" | "MESSAGE", message: linkedinSent.content,
        });
        if (approvedClaim) await settleMessageApproval(approvedClaim.id, approvedClaim.teamId, "SENT", "Handed to a person as a LinkedIn task.");
        return { ok: false, held: "task" };
    }
    } catch (error) {
        // The approval was claimed for this send, so a retry would skip it; flag it for a person instead.
        if (approvedClaim) await settleMessageApproval(approvedClaim.id, approvedClaim.teamId, "NEEDS_ATTENTION", "Sending the approved message failed.").catch(() => {});
        throw error;
    }

    const success = result && ((result as any).ok || (result as any).success);
    if (approvedClaim) {
        await settleMessageApproval(approvedClaim.id, approvedClaim.teamId, success ? "SENT" : "NEEDS_ATTENTION", success ? undefined : "The approved message was not confirmed as sent. Check before you send another.");
    }

    if (success) {
        // Update DB status - scoped by resolvedTeamId too, not just id, so
        // this mutation's own safety doesn't depend solely on the per-branch
        // ownership checks above holding true (OPEN-231).
        const updateWhere: { id: string; teamId?: string } = { id: leadId };
        if (resolvedTeamId) updateWhere.teamId = resolvedTeamId;
        // The step name must not replace an opt-out or a status further along (engaged, replied, booked, won,
        // lost): the check is in the write itself, so a change that landed during the send still holds.
        await prisma.lead.updateMany({
            where: {
                ...updateWhere,
                NOT: [
                    { status: { in: optedOutStatuses(), mode: "insensitive" } },
                    { status: { in: ADVANCED_LEAD_STATUSES, mode: "insensitive" } },
                ],
            },
            data: { status: action } // e.g., "VISIT", "CONNECT"
        }).catch(e => console.error("Failed to update lead status", e));

        // Record what was sent, so a reply can be tied back to the prompt that wrote it. Best effort:
        // the message is already out, so a failed write must not fail the step.
        if (linkedinSent) {
            await prisma.message.create({
                data: {
                    leadId, content: linkedinSent.content, direction: "OUTBOUND", platform: "LINKEDIN", sender: "AI",
                    status: "sent", isRead: true,
                    ...(linkedinSent.provenance ? { copyProvenance: linkedinSent.provenance } : {}),
                },
            }).catch(e => console.error("Failed to record the LinkedIn message", e));
        }

        // Schedule next step
        await SequenceService.scheduleNextStep(leadId, url, action as SequenceStep, resolvedTeamId, variantId);
    } else if (action === "VISIT") {
        // The visit is only a courtesy: a profile that does not open must not end the lead's sequence.
        await SequenceService.scheduleNextStep(leadId, url, "VISIT", resolvedTeamId, variantId);
    }

    return result;
}
