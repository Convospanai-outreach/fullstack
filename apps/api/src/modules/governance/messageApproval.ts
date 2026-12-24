import { prisma } from "@/lib/db";
import { findHoldbacks } from "@/lib/draftHoldbacks";
import { JobQueue, type JobPayload, type JobType } from "@/lib/queue";
import { loadHoldbackContext } from "./draftHoldbackContext";
import { readProvenance, type CopyProvenance } from "@/modules/email-campaigner/service/copyProvenance";
import { checkMessage, holdReason, messageChecksOn, type Facts } from "@/modules/email-campaigner/service/messageCheck";

// Per-message approval for AI-written outreach. A worker that has just written an email or a
// LinkedIn message calls gateAiMessage before sending: unless the team opted out, the message is
// held as a MESSAGE_SEND approval, and approving it re-runs the original job with the stored text.

export const MESSAGE_ACTION_TYPE = "MESSAGE_SEND";
export const MESSAGE_APPROVAL_TTL_MS = 48 * 60 * 60 * 1000;
export const GENERATION_RETRIES = 2;

// Statuses beyond the PENDING / APPROVED / REJECTED that approvals already use.
const APPROVED = "APPROVED";
const EXECUTING = "EXECUTING";
const SENT = "SENT";
const NEEDS_ATTENTION = "NEEDS_ATTENTION";

export type MessageChannel = "EMAIL" | "CONNECT" | "MESSAGE" | "WHATSAPP";

export type HeldMessage = {
    jobType: JobType;
    jobPayload: JobPayload;
    channel: MessageChannel;
    subject?: string;
    body: string;
    // Which prompt versions wrote the text (copyProvenance.ts). Reviewers approve or reject the text as
    // written, so it still describes what is sent.
    copyProvenance?: CopyProvenance;
};

type GateInput = HeldMessage & {
    teamId: string | null | undefined;
    leadId: string;
    // The campaign owner, used as the requester when there is one.
    requesterHint?: string | null | undefined;
    // Prompt text the draft must not repeat. The leak check only runs when this is given.
    protectedTexts?: string[];
    // Why a person must read this draft even when approvals and autopilot checks would let it go
    // (e.g. it states a fact the writer was never given). Held as a pending approval.
    holdForReview?: string;
    // For text the AI wrote: what we know about the person, and everything the writer was given (see checkMessage).
    check?: { name?: string | null | undefined; prospect: Facts; given?: unknown };
};

export type GateResult =
    // copyProvenance: what was passed in, with the verdict of the message check. Save it with the sent message.
    | { send: true; copyProvenance?: CopyProvenance }
    | { send: false; held: "approval"; approvalId: string }
    | { send: false; held: "needs_attention" };

export type ApprovedMessage =
    | { state: "ready"; subject?: string; body: string; copyProvenance?: CopyProvenance }
    | { state: "already_handled" | "expired" | "not_approved" };

function entityIdFor(leadId: string, channel: MessageChannel) {
    return `${leadId}:${channel}`;
}

// A team with no policy row is on the default, which is approval required.
export async function messageApprovalRequired(teamId: string): Promise<boolean> {
    const policy = await prisma.organizationPolicy.findUnique({
        where: { organizationId: teamId },
        select: { requiresMessageApproval: true },
    });
    return policy?.requiresMessageApproval ?? true;
}

// WhatsApp sends a person writes themselves (manual send, Inbox reply) wait for approval only when the
// team turned this on; no policy row means off.
export async function whatsAppApprovalRequired(teamId: string): Promise<boolean> {
    const policy = await prisma.organizationPolicy.findUnique({
        where: { organizationId: teamId },
        select: { requiresWhatsAppApproval: true },
    });
    return policy?.requiresWhatsAppApproval ?? false;
}

// Runs `generate` up to 1 + retries times; null when every attempt threw or came back empty.
export async function generateWithRetry<T>(
    generate: () => Promise<T | null | undefined | "">,
    retries = GENERATION_RETRIES,
): Promise<T | null> {
    for (let attempt = 0; attempt <= retries; attempt++) {
        try {
            const result = await generate();
            if (result) return result;
        } catch (error) {
            console.warn(`[MessageApproval] Generation attempt ${attempt + 1} failed`, error instanceof Error ? error.message : error);
        }
    }
    return null;
}

async function resolveRequesterId(teamId: string, hint?: string | null) {
    if (hint) return hint;
    const member = await prisma.user.findFirst({ where: { memberships: { some: { teamId } } }, select: { id: true } });
    return member?.id ?? null;
}

// Records that nothing was sent and a person needs to look: generation kept failing, or no
// approval could be requested. Best effort - the caller blocks the send either way.
export async function flagNeedsAttention(input: {
    teamId: string | null | undefined;
    leadId: string;
    channel: MessageChannel;
    reason: string;
    requesterHint?: string | null | undefined;
    // The job that failed to write the message, kept so a person can retry it or write the message
    // themselves from the approvals page.
    job?: { jobType: JobType; jobPayload: JobPayload };
}) {
    console.error("[MessageApproval] Message needs attention", { leadId: input.leadId, channel: input.channel, reason: input.reason });
    if (!input.teamId) return;
    try {
        const entityId = entityIdFor(input.leadId, input.channel);
        const existing = await prisma.approvalRequest.findFirst({
            where: { teamId: input.teamId, entityType: "Lead", entityId, actionType: MESSAGE_ACTION_TYPE, status: NEEDS_ATTENTION, createdAt: { gt: new Date(Date.now() - MESSAGE_APPROVAL_TTL_MS) } },
            select: { id: true },
        });
        if (existing) return;
        const requesterId = await resolveRequesterId(input.teamId, input.requesterHint);
        if (!requesterId) return;
        await prisma.approvalRequest.create({
            data: {
                teamId: input.teamId,
                requesterId,
                actionType: MESSAGE_ACTION_TYPE,
                entityType: "Lead",
                entityId,
                status: NEEDS_ATTENTION,
                reason: input.reason,
                payload: { channel: input.channel, leadId: input.leadId, ...(input.job ?? {}) } as any,
            },
        });
    } catch (error) {
        console.error("[MessageApproval] Could not record needs-attention", error instanceof Error ? error.message : error);
    }
}

// An earlier attempt of this job died while it sent an email (see JobQueue.markSendStarted), so a person must look.
// Unlike flagNeedsAttention this always gets its own row, one per job: an older notice about the lead would offer to try
// again without a warning. It throws when the row cannot be saved, so the job runs again; that attempt does not send either.
export async function flagInterruptedSend(jobId: string, input: {
    teamId: string | null | undefined;
    leadId: string;
    requesterHint?: string | null | undefined;
    job: { jobType: JobType; jobPayload: JobPayload };
}) {
    const reason = "Sending this email was interrupted. It may have been sent, so check before you send another.";
    const requesterId = input.teamId && await resolveRequesterId(input.teamId, input.requesterHint);
    if (!input.teamId || !requesterId) throw new Error(reason);
    await prisma.approvalRequest.upsert({
        where: { id: jobId },
        update: {},
        create: {
            id: jobId,
            teamId: input.teamId,
            requesterId,
            actionType: MESSAGE_ACTION_TYPE,
            entityType: "Lead",
            entityId: entityIdFor(input.leadId, "EMAIL"),
            status: NEEDS_ATTENTION,
            reason,
            payload: { channel: "EMAIL", leadId: input.leadId, ...input.job } as any,
        },
    });
}

// What the holdback rules found in this draft, or "". A draft that cannot be checked is held too.
async function holdbacksIn(input: GateInput, teamId: string): Promise<string> {
    try {
        const context = await loadHoldbackContext(teamId, input.leadId);
        return findHoldbacks({ subject: input.subject, body: input.body, protectedTexts: input.protectedTexts ?? [], ...context }).map((h) => h.message).join(" ");
    } catch (error) {
        console.error("[MessageApproval] Could not check a draft before sending", error instanceof Error ? error.message : error);
        return "the draft could not be checked.";
    }
}

// Decides whether a message the worker just wrote may go out now.
export async function gateAiMessage(input: GateInput): Promise<GateResult> {
    const { teamId, leadId, channel } = input;
    if (!teamId) {
        // Approvals belong to a team; with none to attach to, the safe answer is not to send.
        await flagNeedsAttention({ teamId, leadId, channel, reason: "No team found for this lead, so the message could not be sent for approval." });
        return { send: false, held: "needs_attention" };
    }
    // The check runs for every team and its verdict is saved; only with the team's switch on can it hold the message.
    let failed = "";
    if (input.check) {
        const on = await messageChecksOn(teamId);
        const check = await checkMessage({
            draft: { ...(input.subject === undefined ? {} : { subject: input.subject }), body: input.body },
            channel, provenance: input.copyProvenance, teamId, on, ...input.check,
        });
        if (on) failed = holdReason(check);
        if (input.copyProvenance) input = { ...input, copyProvenance: { ...input.copyProvenance, check } };
    }
    // Review may be required anyway, but a draft with a problem must still say so (flagged), or the approvals page
    // would let it through as a routine one (bulk approve skips only flagged holds).
    const problems = input.holdForReview ? "" : [failed, await holdbacksIn(input, teamId)].filter(Boolean).join(" ");
    const problem = input.holdForReview || (problems && `Held before sending: ${problems}`);
    if (!problem && !(await messageApprovalRequired(teamId))) return { send: true, ...(input.copyProvenance ? { copyProvenance: input.copyProvenance } : {}) };

    return holdMessage(input, teamId, problem || `AI-written ${channel.toLowerCase()} message waiting for review`, true, Boolean(problem));
}

// Holds the message as a pending MESSAGE_SEND approval; one already waiting for this lead and channel is reused.
// reuseDifferentText false: a message a person wrote is never swallowed by a pending one with other text.
async function holdMessage(input: GateInput, teamId: string, reason: string, reuseDifferentText = true, flagged = false): Promise<GateResult> {
    const { leadId, channel } = input;
    const entityId = entityIdFor(leadId, channel);
    const now = new Date();
    const pendingWhere = { teamId, entityType: "Lead", entityId, actionType: MESSAGE_ACTION_TYPE, status: "PENDING", autoDenyAt: { gt: now } };
    // A message a person wrote is only reused by a pending approval with the same text, and any of the
    // pending ones may hold it, not just the first the database returns.
    const pending = reuseDifferentText
        ? await prisma.approvalRequest.findFirst({ where: pendingWhere, select: { id: true, payload: true } })
        : (await prisma.approvalRequest.findMany({ where: pendingWhere, select: { id: true, payload: true }, take: 20 }))
            .find((row) => readHeld(row.payload)?.body === input.body) ?? null;
    if (pending) {
        // A flagged draft reusing a routine hold must make that hold flagged, or bulk approve could send it unread.
        const stored = pending.payload as Record<string, unknown> | null;
        if (flagged && stored && typeof stored === "object" && stored.flagged !== true) {
            await prisma.approvalRequest.updateMany({ where: { id: pending.id, status: "PENDING" }, data: { payload: { ...stored, flagged: true } as any } });
        }
        return { send: false, held: "approval", approvalId: pending.id };
    }

    const requesterId = await resolveRequesterId(teamId, input.requesterHint);
    if (!requesterId) {
        await flagNeedsAttention({ teamId, leadId, channel, reason: "No team member found to request approval from." });
        return { send: false, held: "needs_attention" };
    }

    const held: HeldMessage = { jobType: input.jobType, jobPayload: input.jobPayload, channel, body: input.body, ...(input.subject ? { subject: input.subject } : {}), ...(input.copyProvenance ? { copyProvenance: input.copyProvenance } : {}) };
    const request = await prisma.approvalRequest.create({
        data: {
            teamId,
            requesterId,
            actionType: MESSAGE_ACTION_TYPE,
            entityType: "Lead",
            entityId,
            status: "PENDING",
            tier: "QUEUED",
            reason,
            payload: { ...held, leadId, flagged },
            autoDenyAt: new Date(now.getTime() + MESSAGE_APPROVAL_TTL_MS),
        },
        select: { id: true },
    });
    return { send: false, held: "approval", approvalId: request.id };
}

type MessageRequest = { id: string; status: string; payload: unknown };

function readHeld(payload: unknown): HeldMessage | null {
    if (typeof payload !== "object" || payload === null) return null;
    const p = payload as Partial<HeldMessage>;
    if (typeof p.jobType !== "string" || typeof p.body !== "string" || !p.jobPayload || !p.channel) return null;
    return p as HeldMessage;
}

// A message a person wrote and the team wants reviewed first (WhatsApp send approval setting).
export async function holdWhatsAppSend(input: { teamId: string; userId: string; leadId: string; message: string; payload: JobPayload }): Promise<GateResult> {
    return holdMessage(
        { teamId: input.teamId, leadId: input.leadId, channel: "WHATSAPP", jobType: "whatsapp_send", jobPayload: input.payload, body: input.message, requesterHint: input.userId },
        input.teamId,
        "WhatsApp message waiting for review",
        false,
    );
}

// Approving queues the original job again with the approved text, once: the job's idempotency
// key is the approval id, so a second click (or a retried request) cannot send twice. An
// approval past its 48 hours is never approved late.
export async function approveMessageSend(request: MessageRequest, teamId: string, reviewerId: string | null) {
    if (request.status === EXECUTING || request.status === SENT) return;
    if (request.status === "PENDING") {
        const decided = await prisma.approvalRequest.updateMany({
            where: { id: request.id, teamId, status: "PENDING", autoDenyAt: { gt: new Date() } },
            data: { status: "APPROVED", reviewerId, reviewedAt: new Date() },
        });
        if (decided.count === 0) throw new Error("This message approval has expired or was already decided.");
    } else if (request.status !== "APPROVED") {
        throw new Error(`This message approval is already ${request.status.toLowerCase().replaceAll("_", " ")}.`);
    }

    const held = readHeld(request.payload);
    if (!held) throw new Error("This message approval has no message to send.");
    await JobQueue.enqueue(held.jobType, { ...held.jobPayload, approvedMessageId: request.id }, {
        teamId,
        idempotencyKey: `approved_message_${request.id}`,
    });
}

// Rejecting only applies to a message still waiting; one already approved or sent is left alone.
export async function rejectMessageSend(requestId: string, teamId: string, reviewerId: string | null, reason?: string) {
    await prisma.approvalRequest.updateMany({
        where: { id: requestId, teamId, status: "PENDING" },
        data: { status: "REJECTED", reviewerId, reviewedAt: new Date(), ...(reason ? { reviewNote: reason } : {}) },
    });
}

// An earlier attempt claimed the approval and never wrote back what happened, most likely because its worker died.
// Nothing is sent again: it ends as sent when the email was saved, else a person must look. Only a row still in EXECUTING
// changes, and an attempt that was merely slow still writes its own outcome over this one.
async function settleInterruptedSend(approvalId: string, teamId: string, payload: unknown) {
    const channel = readHeld(payload)?.channel;
    const saved = channel === "EMAIL"
        && await prisma.email.findFirst({ where: { idempotencyKey: `approved_message_${approvalId}` }, select: { id: true } });
    // LinkedIn text only becomes a task for a person, so sending it again is safe.
    const isTask = channel === "CONNECT" || channel === "MESSAGE";
    const interrupted = isTask
        ? { reviewNote: "This was interrupted before it finished. If you do not see a LinkedIn task for this lead, send it again.", payload: { ...(payload as object), resendable: true } }
        : { reviewNote: "Sending this message was interrupted. It may have been sent, so check before you send another." };
    await prisma.approvalRequest.updateMany({
        where: { id: approvalId, teamId, actionType: MESSAGE_ACTION_TYPE, status: EXECUTING },
        data: saved ? { status: SENT } : { status: NEEDS_ATTENTION, ...interrupted },
    });
}

// The re-run job claims the approval (APPROVED to EXECUTING) before it sends, so a duplicate or
// late run finds nothing to claim. Past its 48 hours the message is held, not sent.
export async function resolveApprovedMessage(approvalId: string, teamId: string): Promise<ApprovedMessage> {
    const claimed = await prisma.approvalRequest.updateMany({
        where: { id: approvalId, teamId, actionType: MESSAGE_ACTION_TYPE, status: "APPROVED", autoDenyAt: { gt: new Date() } },
        data: { status: EXECUTING },
    });
    const request = await prisma.approvalRequest.findFirst({
        where: { id: approvalId, teamId, actionType: MESSAGE_ACTION_TYPE },
        select: { id: true, status: true, autoDenyAt: true, payload: true },
    });
    if (!request) return { state: "not_approved" };

    if (claimed.count === 0) {
        if (request.status === EXECUTING) await settleInterruptedSend(approvalId, teamId, request.payload);
        if (request.status === EXECUTING || request.status === SENT) return { state: "already_handled" };
        if (request.status === "APPROVED") {
            await settleMessageApproval(approvalId, teamId, "NEEDS_ATTENTION", "The approval expired before the message could be sent.");
            return { state: "expired" };
        }
        return { state: "not_approved" };
    }

    const held = readHeld(request.payload);
    if (!held) {
        await settleMessageApproval(approvalId, teamId, "NEEDS_ATTENTION", "The approved message could not be read.");
        return { state: "not_approved" };
    }
    const stored = readProvenance(held.copyProvenance);
    const copyProvenance = stored?.check ? { ...stored, check: { ...stored.check, approved: true as const } } : stored;
    return { state: "ready", body: held.body, ...(held.subject ? { subject: held.subject } : {}), ...(copyProvenance ? { copyProvenance } : {}) };
}

// An approved message whose send was refused before any provider was called, for a wait that
// passes by itself (throttle, daily limit): reopen it and queue the same job for when the wait
// ends, instead of handing it to a person. The row is reopened first, so the job can claim it.
// The original approval deadline stands: a wait that runs past it returns false, and the caller hands the
// message to a person, so old approved text is never sent days later without a new decision.
export async function requeueApprovedMessage(approvalId: string, teamId: string, until: Date, jobType: string, jobPayload: Record<string, unknown>) {
    const reopened = await prisma.approvalRequest.updateMany({
        where: { id: approvalId, teamId, actionType: MESSAGE_ACTION_TYPE, status: EXECUTING, autoDenyAt: { gt: until } },
        data: { status: APPROVED },
    });
    if (reopened.count === 0) return false;
    try {
        await JobQueue.enqueue(jobType as JobType, jobPayload as JobPayload, {
            teamId,
            processAt: until,
            idempotencyKey: `approved_message_${approvalId}_wait_${until.getTime()}`,
        });
        return true;
    } catch {
        await settleMessageApproval(approvalId, teamId, "NEEDS_ATTENTION", "The send could not be rescheduled. Send it again.", { resendable: true });
        return false;
    }
}

// resendable: the send was refused before anything left (postal address, warm-up, holds), so the
// approvals page may offer "Send again". Leave it off whenever the message may have gone out.
export async function settleMessageApproval(approvalId: string, teamId: string, outcome: "SENT" | "NEEDS_ATTENTION", note?: string, opts?: { resendable?: boolean }) {
    let payload: Record<string, unknown> | undefined;
    if (outcome === "NEEDS_ATTENTION" && opts?.resendable) {
        const row = await prisma.approvalRequest.findFirst({ where: { id: approvalId, teamId, actionType: MESSAGE_ACTION_TYPE }, select: { payload: true } });
        const stored = row?.payload;
        if (stored && typeof stored === "object" && !Array.isArray(stored)) payload = { ...(stored as Record<string, unknown>), resendable: true };
    }
    await prisma.approvalRequest.updateMany({
        where: { id: approvalId, teamId, actionType: MESSAGE_ACTION_TYPE },
        data: { status: outcome === "SENT" ? SENT : NEEDS_ATTENTION, ...(note ? { reviewNote: note } : {}), ...(payload ? { payload: payload as any } : {}) },
    });
}
