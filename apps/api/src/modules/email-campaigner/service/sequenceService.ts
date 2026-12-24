import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { emailService } from "@/modules/email-campaigner";
import { assertMailboxCanSend, isSuppressed } from "./googleMailboxService";
import { advanceLeadAfterEmailSent } from "@/lib/crm/leadStageTransitions";
import { WhatsAppService } from "@/services/WhatsAppService";
import { ConsentService } from "@/modules/whatsapp/ConsentService";
import { TemplateGuard } from "@/modules/whatsapp/TemplateGuard";
import { whatsAppApprovalRequired } from "@/modules/governance/messageApproval";
import { getTeamWabaConfig } from "@/modules/whatsapp/wabaCredentials";
import { checkTemplate, templateValues, whatsappRecipient } from "@/modules/whatsapp/whatsappTemplates";
import { resolveMessageTokens, type MissingToken } from "./messageTokens";
import { ALWAYS_HOLD_CODES, preSendCheck, resolveSendSafety } from "@/lib/preSendCheck";
import { isValidTimeZone, nextSendTime, resolveRecipientTimeZone, resolveSendWindow } from "@/lib/sendWindow";
import { logger } from "@/lib/logger";
import { checkSendGate } from "@/modules/governance/lawfulBasis";
import { LEAD_CHECK_HOLD, leadGate } from "@/modules/lead-check/leadGate";

const RUN_DUE_STATUSES = ["SCHEDULED", "RETRY_SCHEDULED"];
// Email retries are spaced 1h apart (see failRun). Resend's send-level idempotency
// key only dedupes for 24h, so retrying past that window on the same key risks a
// genuine duplicate send if an earlier attempt actually reached Resend. Capped
// well under 24 attempts to leave margin for scheduling/processing drift.
const MAX_EMAIL_SEND_ATTEMPTS = 20;
// The same margin by the clock, for an email Resend did not confirm: waits (send window, mailbox limit, reply
// cooldown) can take a day without using up attempts.
const UNCONFIRMED_RETRY_MS = 20 * 60 * 60_000;
// An email step whose merge fields cannot all be filled for this contact waits here until the sender fixes the
// contact or the step, or approves the suggested fallbacks. TOKENS_APPROVED on the run is that approval.
export const TOKENS_HELD_STATUS = "AWAITING_TOKEN_APPROVAL";
export const TOKENS_HELD_CODE = "MISSING_TOKENS";
export const TOKENS_APPROVED_CODE = "TOKENS_APPROVED";
const TOKENS_APPROVED_MARKER = "[tokens-approved] ";
export const SAFETY_APPROVED_CODE = "SAFETY_APPROVED";
const SAFETY_APPROVED_MARKER = "[safety-approved] ";
// A failed send overwrites errorCode, so a retry keeps the approval through the marker in the message.
const approvedAs = (run: any, code: string, marker: string) => run.errorCode === code || Boolean(run.errorMessage?.startsWith(marker));
const LEAD_GATE_RETRY_MS = 10 * 60_000;
const RUN_SUCCESS_STATUSES = ["SENT", "COMPLETED", "AWAITING_MANUAL_REVIEW", "SKIPPED_CONDITION"];
// "dnc" is what ComplianceGuard.enforceOptOut writes (for example after a STOP in an Instagram flow).
const STOP_LEAD_STATUSES = new Set(["replied", "unsubscribed", "do_not_contact", "dnc", "opt_out", "meeting_booked"]);
const STOP_PIPELINE_STATES = new Set(["MEETING_BOOKED", "MEETING_CONFIRMED", "UNSUBSCRIBED"]);
// These describe the email address, not the person, so they stop email steps only (see emailBounced).
const EMAIL_DEAD_STATUSES = new Set(["bounced", "stopped"]);

type SequencePrisma = {
    campaignSequence: any;
    sequenceStep: any;
    sequenceEdge: any;
    sequenceEnrollment: any;
    sequenceStepRun: any;
    suppressionEntry: any;
    message: any;
    whatsAppMessage: any;
    lead: any;
    email: any;
    team: any;
    task: any;
};

type ProcessDueOptions = {
    teamId?: string;
    limit?: number;
    now?: Date;
};

type ExecuteRunOptions = {
    runId: string;
    now?: Date;
    teamId?: string;
};

type ConditionConfig = {
    leadStatusIn?: string[];
    leadStatusNotIn?: string[];
    pipelineStateIn?: string[];
    pipelineStateNotIn?: string[];
    hasEmail?: boolean;
    intentScoreGte?: number;
    churnRiskGte?: number;
    clusterLabelIn?: string[];
};

function db(): SequencePrisma {
    const client = prisma as any;
    const missing = ["campaignSequence", "sequenceStep", "sequenceEnrollment", "sequenceStepRun"]
        .filter((delegate) => !client[delegate]);
    if (missing.length > 0) {
        throw new Error(`Sequence Prisma models are unavailable. Run Prisma generate after adding: ${missing.join(", ")}`);
    }
    return client as SequencePrisma;
}

// Who gets the task for a step a person has to do: the campaign owner, else the team owner,
// else the earliest admin, so a campaign without an owner can't leave the sequence waiting
// on a task nobody has. Null only when the team has no owner or admin with an account.
export async function manualStepAssignee(teamId: string, campaignOwnerId?: string | null): Promise<string | null> {
    if (campaignOwnerId) return campaignOwnerId;
    const admins: Array<{ userId: string | null; role: string }> = await prisma.teamMember.findMany({
        where: { teamId, userId: { not: null }, role: { in: ["OWNER", "owner", "ADMIN", "admin"] } },
        orderBy: { createdAt: "asc" },
        select: { userId: true, role: true },
    });
    const owner = admins.find((member) => member.role.toLowerCase() === "owner");
    return (owner ?? admins[0])?.userId ?? null;
}

function normalize(value: unknown) {
    return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function retryAtForMailbox(reason?: string, now = new Date()) {
    const throttleMatch = reason?.match(/until\s+([0-9T:.\-Z]+)/i);
    if (throttleMatch?.[1]) {
        const parsed = new Date(throttleMatch[1]);
        if (!Number.isNaN(parsed.getTime()) && parsed > now) return parsed;
    }

    const tomorrow = new Date(now);
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    tomorrow.setUTCHours(0, 5, 0, 0);
    return tomorrow;
}

// Timezone offset (ms, positive east of UTC) at a given instant, per IANA zone.
function tzOffsetMs(instant: Date, timeZone: string) {
    const dtf = new Intl.DateTimeFormat("en-US", {
        timeZone,
        hourCycle: "h23",
        year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", second: "2-digit",
    });
    const parts: Record<string, string> = {};
    for (const part of dtf.formatToParts(instant)) {
        if (part.type !== "literal") parts[part.type] = part.value;
    }
    const asUtc = Date.UTC(
        Number(parts.year), Number(parts.month) - 1, Number(parts.day),
        Number(parts.hour), Number(parts.minute), Number(parts.second),
    );
    return asUtc - instant.getTime();
}

// Adds `days` to `now` while preserving its local wall-clock time in `timeZone`,
// so a multi-day delay lands at the same local hour even across a DST transition.
function addLocalDays(now: Date, days: number, timeZone: string) {
    if (days === 0) return now;
    const offsetAtNow = tzOffsetMs(now, timeZone);
    const localAsUtc = now.getTime() + offsetAtNow;
    const shiftedLocalAsUtc = localAsUtc + days * 24 * 60 * 60 * 1000;

    // The offset can differ at the shifted date (DST); resolve it against the shifted instant.
    let guess = new Date(shiftedLocalAsUtc - offsetAtNow);
    const offsetAtShifted = tzOffsetMs(guess, timeZone);
    return new Date(shiftedLocalAsUtc - offsetAtShifted);
}

export function computeScheduledAt(now: Date, step: any, timezone?: string) {
    const days = Number.isFinite(step?.delayDays) ? step.delayDays : 0;
    const hours = Number.isFinite(step?.delayHours) ? step.delayHours : 0;
    const afterDays = addLocalDays(now, days, timezone || "UTC");
    return new Date(afterDays.getTime() + hours * 60 * 60 * 1000);
}

function safeJsonObject(value: string | null | undefined): ConditionConfig {
    if (!value) return {};
    try {
        const parsed = JSON.parse(value);
        return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
        return {};
    }
}

function conditionPasses(step: any, lead: any) {
    const config = safeJsonObject(step?.body);
    const status = normalize(lead?.status);
    const pipelineState = normalize(lead?.pipelineState);
    const clusterLabel = normalize(lead?.clusterLabel);

    if (config.hasEmail === true && !lead?.email) return false;
    if (config.hasEmail === false && lead?.email) return false;
    if (config.leadStatusIn?.length && !config.leadStatusIn.map(normalize).includes(status)) return false;
    if (config.leadStatusNotIn?.map(normalize).includes(status)) return false;
    if (config.pipelineStateIn?.length && !config.pipelineStateIn.map(normalize).includes(pipelineState)) return false;
    if (config.pipelineStateNotIn?.map(normalize).includes(pipelineState)) return false;

    // Engagement/score predicates - lets a sequence branch on what a lead actually
    // did (opened/clicked/replied, scored HOT) instead of only static status fields.
    if (typeof config.intentScoreGte === "number" && (lead?.intentScore ?? 0) < config.intentScoreGte) return false;
    if (typeof config.churnRiskGte === "number" && (lead?.churnRisk ?? 0) < config.churnRiskGte) return false;
    if (config.clusterLabelIn?.length && !config.clusterLabelIn.map(normalize).includes(clusterLabel)) return false;

    return true;
}

function exitReason(lead: any) {
    const status = normalize(lead?.status);
    const pipelineState = normalize(lead?.pipelineState).toUpperCase();
    if (lead?.repliedAt || status === "replied") return "replied";
    if (lead?.unsubscribedAt || status === "unsubscribed") return "unsubscribed";
    if (status === "do_not_contact") return "do_not_contact";
    if (status === "meeting_booked" || STOP_PIPELINE_STATES.has(pipelineState)) return "meeting_booked";
    if (STOP_LEAD_STATUSES.has(status)) return status;
    return null;
}

function emailBounced(lead: any) {
    return Boolean(lead?.bouncedAt) || EMAIL_DEAD_STATUSES.has(normalize(lead?.status)) || normalize(lead?.pipelineState).toUpperCase() === "BOUNCED";
}

// For an email step whose address bounced: carry on only if the sequence can still reach the person another way.
// The whole sequence is checked because a branched sequence's step order is not its path order.
function skipsBouncedEmailStep(steps: Array<{ stepType: string }>): boolean {
    return steps.some((step) => {
        const type = stepType(step);
        return type === "whatsapp" || type === "call" || LINKEDIN_STEP_TYPES.has(type);
    });
}

// A bounced lead's status never moves to REPLIED, so a reply has to be looked up.
async function repliedSince(client: SequencePrisma, leadId: string, since?: Date) {
    const query = { where: { leadId, direction: "INBOUND", createdAt: { gte: since } }, select: { id: true } };
    return Boolean(await client.message.findFirst(query) || await client.whatsAppMessage.findFirst(query));
}

function stepType(step: any) {
    return normalize(step?.stepType).replace(/-/g, "_");
}

const LINKEDIN_STEP_TYPES = new Set(["chat_message", "visit_profile", "li_withdraw", "li_visit", "li_invite", "li_chat", "li_voice"]);
const LINKEDIN_ACTION_LABELS: Record<string, string> = {
    chat_message: "Send chat message",
    visit_profile: "Visit profile",
    li_withdraw: "Withdraw invitation",
    li_visit: "Visit profile",
    li_invite: "Send invitation",
    li_chat: "Send chat message",
    li_voice: "Send voice message",
};

function findLinkedInActionLabel(rawStepType: string) {
    return LINKEDIN_ACTION_LABELS[stepType({ stepType: rawStepType })] || "Take LinkedIn action";
}

// The LinkedIn steps that reach the person. A profile visit or a withdrawn invitation doesn't.
const LINKEDIN_OUTREACH_STEP_TYPES = new Set(["chat_message", "li_invite", "li_chat", "li_voice"]);
// Every way a step type is saved (either case, some with hyphens), listed so the query needs no case-insensitive match.
const savedAs = (types: Set<string>) => ({
    in: [...types].flatMap((type) => [type, type.replace(/_/g, "-")]).flatMap((type) => [type, type.toUpperCase()]),
});
const linkedInKind = (rawStepType: unknown) => {
    const type = stepType({ stepType: rawStepType });
    return type === "li_invite" ? "invite" : LINKEDIN_OUTREACH_STEP_TYPES.has(type) ? "message" : "other";
};

// The LinkedIn steps the extension can write a fresh draft for: an invitation note or a message.
export type LinkedInDraftKind = "connect" | "followUp";
const LINKEDIN_DRAFT_KINDS: Record<string, LinkedInDraftKind> = { li_invite: "connect", chat_message: "followUp", li_chat: "followUp" };

export function linkedInDraftKind(rawStepType: string): LinkedInDraftKind | null {
    return LINKEDIN_DRAFT_KINDS[stepType({ stepType: rawStepType })] ?? null;
}

// A LinkedIn step belongs to the owner of its campaign. One whose campaign has no owner is
// anyone's in the team.
function isLinkedInStepFor(run: any, userId: string) {
    const ownerId = run.enrollment?.campaign?.ownerId;
    return !ownerId || ownerId === userId;
}

// Why a waiting LinkedIn step must not be shown, drafted or ticked off for this lead, or null to allow it.
// The same rule that ends a sequence: opted out, replied or meeting booked. A bounced email address does not count.
function linkedInStopReason(lead: { status?: string | null; pipelineState?: string | null }): string | null {
    return exitReason(lead);
}

// The weekly limit as the due list applies it: invitations beyond inviteSlots are reported, not listed.
export type DueQueue = { inviteSlots: number; heldRunIds: string[]; truncated: boolean };
const MAX_DUE_PAGES = 25;

export class SequenceService {
    static async processDue(options: ProcessDueOptions = {}) {
        const client = db();
        const now = options.now ?? new Date();
        const limit = Math.min(Math.max(options.limit ?? 25, 1), 100);

        await this.seedDueEnrollmentRuns({ ...options, limit, now });

        const candidates = await client.sequenceStepRun.findMany({
            where: {
                ...(options.teamId ? { teamId: options.teamId } : {}),
                status: { in: RUN_DUE_STATUSES },
                scheduledAt: { lte: now },
                enrollment: { sequence: { status: { not: "PAUSED" } } },
            },
            orderBy: [{ scheduledAt: "asc" }, { createdAt: "asc" }],
            take: limit,
        });

        const results = [];
        for (const candidate of candidates) {
            const claimed = await this.claimRun(candidate.id, now);
            if (!claimed) continue;
            results.push(await this.executeRun({ runId: candidate.id, now }));
        }

        return { processed: results.length, results };
    }

    static async executeRun(options: ExecuteRunOptions) {
        const client = db();
        const now = options.now ?? new Date();
        const run = await client.sequenceStepRun.findUnique({
            where: { id: options.runId },
            include: {
                step: true,
                enrollment: { include: { lead: true, sequence: true, campaign: { select: { ownerId: true } } } },
            },
        });

        if (!run) throw new Error(`Sequence step run ${options.runId} not found`);
        // options.teamId is caller-supplied (from the enqueuing job payload), not
        // derived from the run itself - without this check, any team could force-
        // execute (and re-send) another team's sequence step run by guessing its id.
        if (options.teamId && run.teamId !== options.teamId) {
            throw new Error(`Sequence step run ${options.runId} does not belong to team ${options.teamId}`);
        }
        if (!run.teamId || !run.leadId) {
            await this.failRun(run.id, "VALIDATION_ERROR", "Sequence sends require teamId and leadId.", false, now);
            return { runId: run.id, status: "FAILED", errorCode: "VALIDATION_ERROR" };
        }

        if (run.enrollment?.sequence?.status === "PAUSED") {
            await client.sequenceStepRun.updateMany({
                where: { id: run.id, status: "RUNNING" },
                data: { status: "SCHEDULED", startedAt: null, scheduledAt: now },
            });
            return { runId: run.id, status: "PAUSED" };
        }
        const lead = run.enrollment?.lead || await client.lead.findUnique({ where: { id: run.leadId } });
        const reason = exitReason(lead)
            ?? (emailBounced(lead) && await repliedSince(client, run.leadId, run.enrollment?.createdAt) ? "replied" : null);
        if (reason) {
            await this.exitEnrollment(run, `EXIT_${reason.toUpperCase()}`, now);
            return { runId: run.id, status: "SKIPPED_EXITED", reason };
        }

        const type = stepType(run.step);
        if (type === "manual_review") {
            await client.sequenceStepRun.update({
                where: { id: run.id },
                data: { status: "AWAITING_MANUAL_REVIEW", completedAt: now },
            });
            await client.sequenceEnrollment.update({
                where: { id: run.enrollmentId },
                data: { status: "MANUAL_REVIEW", lastRunAt: now, nextRunAt: null },
            });
            return { runId: run.id, status: "AWAITING_MANUAL_REVIEW" };
        }

        if (type === "condition") {
            const passed = conditionPasses(run.step, lead);
            await client.sequenceStepRun.update({
                where: { id: run.id },
                data: { status: passed ? "COMPLETED" : "SKIPPED_CONDITION", completedAt: now },
            });
            await this.scheduleNextStep(run, now, passed ? "yes" : "no");
            return { runId: run.id, status: passed ? "COMPLETED" : "SKIPPED_CONDITION" };
        }

        if (type === "delay") {
            await client.sequenceStepRun.update({
                where: { id: run.id },
                data: { status: "COMPLETED", completedAt: now },
            });
            await this.scheduleNextStep(run, now);
            return { runId: run.id, status: "COMPLETED" };
        }

        // Every step from here on contacts the lead.
        const retryAt = await this.leadCheckHold(run, now);
        if (retryAt) return { runId: run.id, status: "SCHEDULED", reason: "lead_check", retryAt };

        if (type === "whatsapp") {
            return this.executeWhatsAppRun(run, lead, now);
        }

        if (type === "call") {
            return this.executeCallRun(run, lead, now);
        }

        if (LINKEDIN_STEP_TYPES.has(type)) {
            return this.executeLinkedInRun(run, lead, now);
        }

        if (type !== "email") {
            await this.failRun(run.id, "UNSUPPORTED_STEP_TYPE", `Unsupported sequence step type: ${run.step?.stepType}`, false, now);
            return { runId: run.id, status: "FAILED", errorCode: "UNSUPPORTED_STEP_TYPE" };
        }

        return this.executeEmailRun(run, lead, now);
    }

    private static async seedDueEnrollmentRuns(options: Required<Pick<ProcessDueOptions, "limit" | "now">> & Pick<ProcessDueOptions, "teamId">) {
        const client = db();
        const enrollments = await client.sequenceEnrollment.findMany({
            where: {
                ...(options.teamId ? { teamId: options.teamId } : {}),
                status: "ACTIVE",
                nextRunAt: { lte: options.now },
                sequence: { status: { not: "PAUSED" } },
            },
            include: {
                lead: true,
                sequence: { include: { steps: { where: { status: "ACTIVE" }, orderBy: { stepOrder: "asc" } } } },
            },
            orderBy: [{ nextRunAt: "asc" }, { createdAt: "asc" }],
            take: options.limit,
        });

        for (const enrollment of enrollments) {
            const claimed = await client.sequenceEnrollment.updateMany({
                where: { id: enrollment.id, status: "ACTIVE", nextRunAt: enrollment.nextRunAt },
                data: { status: "SCHEDULING", nextRunAt: null },
            });
            if (claimed.count === 0) continue;

            const reason = exitReason(enrollment.lead);
            if (reason) {
                await client.sequenceEnrollment.update({
                    where: { id: enrollment.id },
                    data: { status: "EXITED", completedAt: options.now, cancelledAt: options.now, exitReason: reason },
                });
                continue;
            }

            // stepOrder-based lookup, not edge-based: this only ever needs to find the enrollment's
            // very first step (currentStepOrder starts at 0) or recover a run that failed to get
            // created after a previous step completed. Every other transition already has its
            // SequenceStepRun pre-created by scheduleNextStep()/resolveNextStep() via the real
            // edge graph, so this candidate is only used when no run exists yet at all.
            const step = enrollment.sequence?.steps?.find((candidate: any) => candidate.stepOrder > enrollment.currentStepOrder);
            if (!step) {
                await client.sequenceEnrollment.update({
                    where: { id: enrollment.id },
                    data: { status: "COMPLETED", completedAt: options.now },
                });
                continue;
            }

            const existing = await client.sequenceStepRun.findFirst({
                where: {
                    enrollmentId: enrollment.id,
                    sequenceStepId: step.id,
                    status: { in: [...RUN_DUE_STATUSES, "RUNNING", ...RUN_SUCCESS_STATUSES] },
                },
            });

            if (!existing) {
                await client.sequenceStepRun.create({
                    data: {
                        teamId: enrollment.teamId,
                        enrollmentId: enrollment.id,
                        sequenceStepId: step.id,
                        mailboxId: enrollment.mailboxId,
                        leadId: enrollment.leadId,
                        campaignId: enrollment.campaignId,
                        status: "SCHEDULED",
                        scheduledAt: options.now,
                    },
                });
            }

            await client.sequenceEnrollment.update({
                where: { id: enrollment.id },
                data: { status: "ACTIVE" },
            });
        }
    }

    private static async claimRun(runId: string, now: Date) {
        const result = await db().sequenceStepRun.updateMany({
            where: { id: runId, status: { in: RUN_DUE_STATUSES }, scheduledAt: { lte: now } },
            data: { status: "RUNNING", startedAt: now, attemptCount: { increment: 1 } },
        });
        return result.count === 1;
    }

    // The reasons to hold this email, or null to send it. Team setting `sendSafety.mode`: off skips the
    // check, warn logs the reasons and sends, hold returns them. Never throws: if the team cannot be read the
    // email is sent, as it was before the gate existed.
    private static async safetyHold(run: any, lead: any, subject: string, body: string): Promise<{ code: string; message: string }[] | null> {
        try {
            const team = await db().team.findUnique({ where: { id: run.teamId }, select: { sendSafety: true, mailingAddress: true } });
            const settings = resolveSendSafety(team?.sendSafety);
            if (settings.mode === "off") return null;
            const result = preSendCheck({ to: lead.email, subject, body, kind: "sequence", settings, postalAddress: team?.mailingAddress ?? null, emailStatus: lead.emailStatus });
            if (result.ok) return null;
            if (settings.mode === "warn") {
                // Warn mode only logs, except for an address known to be undeliverable: that never goes out.
                const always = result.reasons.filter((r) => ALWAYS_HOLD_CODES.includes(r.code as any));
                if (always.length > 0) return always;
                logger.warn("[SequenceService] Pre-send check would hold this email", { runId: run.id, teamId: run.teamId, codes: result.reasons.map((r) => r.code) });
                return null;
            }
            return result.reasons;
        } catch (error) {
            logger.warn("[SequenceService] Pre-send check skipped", { runId: run.id, error: error instanceof Error ? error.message : String(error) });
            return null;
        }
    }

    // When the recipient's window is closed, the time to try again (next window start plus jitter); null to send now.
    // Team setting `sendSafety.sendWindow`, off unless enabled. Never throws: on any failure the email goes out as before.
    private static async windowDelay(run: any, lead: any, now: Date): Promise<{ at: Date; timeZone: string; source: string } | null> {
        try {
            const team = await db().team.findUnique({ where: { id: run.teamId }, select: { sendSafety: true } });
            const raw = team?.sendSafety && typeof team.sendSafety === "object" ? (team.sendSafety as Record<string, unknown>)["sendWindow"] : null;
            const window = resolveSendWindow(raw);
            if (!window.enabled) return null;
            // The sequence's own zone is the fallback only when it is a real zone; otherwise the team's window zone.
            const sequenceZone = run.enrollment?.sequence?.timezone;
            const { timeZone, source } = resolveRecipientTimeZone(lead, isValidTimeZone(sequenceZone) ? sequenceZone : window.timeZone);
            const at = nextSendTime(now, timeZone, window, run.id);
            return at ? { at, timeZone, source } : null;
        } catch (error) {
            logger.warn("[SequenceService] Send window skipped", { runId: run.id, error: error instanceof Error ? error.message : String(error) });
            return null;
        }
    }

    // Puts the step back when the lead check does not let the lead have a first message yet, and says until when.
    // An email a person approved always goes, and so does the retry of one Resend may have sent (failedAt, see
    // executeEmailRun). Waiting is not a failed attempt.
    private static async leadCheckHold(run: any, now: Date): Promise<Date | null> {
        if (run.failedAt) return null;
        if (approvedAs(run, SAFETY_APPROVED_CODE, SAFETY_APPROVED_MARKER) || approvedAs(run, TOKENS_APPROVED_CODE, TOKENS_APPROVED_MARKER)) return null;
        // Nothing takes back a RUNNING step, so an error here holds the step instead of leaving it there.
        const gate = await leadGate({ leadId: run.leadId }).catch((error: unknown) => {
            logger.error("[SequenceService] Lead check not read, step put back", { runId: run.id, error: error instanceof Error ? error.message : String(error) });
            return { go: false as const, retryAt: new Date(now.getTime() + LEAD_GATE_RETRY_MS) };
        });
        if (gate.go) return null;
        await db().sequenceStepRun.update({
            where: { id: run.id },
            data: { status: "SCHEDULED", scheduledAt: gate.retryAt, startedAt: null, attemptCount: { decrement: 1 }, errorCode: LEAD_CHECK_HOLD, errorMessage: null },
        });
        return gate.retryAt;
    }

    private static async executeEmailRun(run: any, lead: any, now: Date) {
        const client = db();
        if (!lead?.email) {
            await this.failRun(run.id, "MISSING_EMAIL", "Lead has no email address.", false, now);
            return { runId: run.id, status: "FAILED", errorCode: "MISSING_EMAIL" };
        }

        const duplicateSuccess = await client.sequenceStepRun.findFirst({
            where: {
                id: { not: run.id },
                enrollmentId: run.enrollmentId,
                sequenceStepId: run.sequenceStepId,
                status: { in: ["SENT", "COMPLETED"] },
                OR: [{ emailId: { not: null } }, { providerMessageId: { not: null } }],
            },
        });
        if (duplicateSuccess) {
            await client.sequenceStepRun.update({
                where: { id: run.id },
                data: { status: "SKIPPED_DUPLICATE", completedAt: now, errorCode: "DUPLICATE_SUCCESS" },
            });
            await this.scheduleNextStep(run, now);
            return { runId: run.id, status: "SKIPPED_DUPLICATE" };
        }

        // A bounce says the address is dead, not that the person said no. Any other suppression, or one whose
        // reason can't be read, ends the enrollment.
        const suppressed = await isSuppressed(run.teamId, lead.email);
        const bounced = suppressed
            ? (await client.suppressionEntry.findUnique({
                where: { teamId_email: { teamId: run.teamId, email: lead.email.toLowerCase() } },
                select: { reason: true },
            }))?.reason === "BOUNCE"
            : emailBounced(lead);

        if (suppressed || bounced) {
            await client.sequenceStepRun.update({
                where: { id: run.id },
                data: { status: "SKIPPED_SUPPRESSED", completedAt: now, errorCode: bounced ? "EMAIL_BOUNCED" : "SUPPRESSED" },
            });
            const carryOn = bounced && skipsBouncedEmailStep(await client.sequenceStep.findMany({
                where: { sequenceId: run.enrollment.sequenceId },
                select: { stepType: true },
            }));
            if (carryOn) {
                await this.scheduleNextStep(run, now);
            } else {
                await client.sequenceEnrollment.update({
                    where: { id: run.enrollmentId },
                    data: { status: "EXITED", completedAt: now, cancelledAt: now, exitReason: suppressed ? "suppressed" : "bounced" },
                });
            }
            return { runId: run.id, status: "SKIPPED_SUPPRESSED" };
        }

        // failedAt on a run that is due again: Resend did not confirm an earlier try (set below), so the lead may have
        // the email. Without the mailbox that tried, or once Resend forgets the key, a retry could be a second copy.
        if (run.failedAt && (!run.mailboxId || now.getTime() - run.failedAt.getTime() > UNCONFIRMED_RETRY_MS)) {
            await this.failRun(run.id, "EMAIL_UNCONFIRMED", "Resend did not confirm this email. It may have been sent, so it was not sent again.", false, now);
            return { runId: run.id, status: "FAILED", errorCode: "EMAIL_UNCONFIRMED" };
        }

        if (run.mailboxId) {
            const mailboxCheck = await assertMailboxCanSend(run.teamId, run.mailboxId);
            if (!mailboxCheck.ok) {
                const retryAt = retryAtForMailbox(mailboxCheck.reason, now);
                await client.sequenceStepRun.update({
                    where: { id: run.id },
                    data: {
                        status: "RETRY_SCHEDULED",
                        scheduledAt: retryAt,
                        errorCode: "MAILBOX_NOT_READY",
                        errorMessage: mailboxCheck.reason,
                    },
                });
                return { runId: run.id, status: "RETRY_SCHEDULED", retryAt };
            }
        }

        // Recipient send window: outside it the run waits for the next window start. A wait is not a failed attempt.
        const wait = await this.windowDelay(run, lead, now);
        if (wait) {
            await client.sequenceStepRun.update({
                where: { id: run.id },
                // errorCode / errorMessage are left alone: an approved held email keeps its approval through them.
                data: { status: "SCHEDULED", scheduledAt: wait.at, attemptCount: { decrement: 1 } },
            });
            logger.info("[SequenceService] Outside the recipient's send window, rescheduled", { runId: run.id, retryAt: wait.at.toISOString(), timeZone: wait.timeZone, source: wait.source });
            return { runId: run.id, status: "SCHEDULED", reason: "outside_send_window", retryAt: wait.at };
        }

        const subject = typeof run.step?.subject === "string" && run.step.subject.trim()
            ? run.step.subject.trim()
            : "Following up";
        const body = typeof run.step?.body === "string" && run.step.body.trim()
            ? run.step.body
            : "";
        if (!body) {
            await this.failRun(run.id, "MISSING_BODY", "Email sequence step has no body.", false, now);
            return { runId: run.id, status: "FAILED", errorCode: "MISSING_BODY" };
        }

        // SAFETY_APPROVED means the sender saw the safety warnings and approved; TOKENS_APPROVED only covers
        // merge-field fallbacks, so the safety gate still runs for it.
        const safetyReviewed = approvedAs(run, SAFETY_APPROVED_CODE, SAFETY_APPROVED_MARKER);
        const approved = safetyReviewed || approvedAs(run, TOKENS_APPROVED_CODE, TOKENS_APPROVED_MARKER);
        const resolvedSubject = resolveMessageTokens(subject, lead, { useSuggestedFallbacks: approved });
        const resolvedBody = resolveMessageTokens(body, lead, { useSuggestedFallbacks: approved, html: true });
        const problems = new Map<string, MissingToken>();
        for (const m of [...resolvedSubject.missing, ...resolvedBody.missing]) problems.set(m.token, m);
        // Once approved, only what a fallback cannot cover still holds the email (a mistyped field, a missing property).
        const blocking = [...problems.values()].filter((m) => !approved || m.reason === "unknown" || m.suggestedFallback === null);
        if (blocking.length > 0) {
            await client.sequenceStepRun.update({
                where: { id: run.id },
                data: {
                    status: TOKENS_HELD_STATUS,
                    completedAt: now,
                    errorCode: TOKENS_HELD_CODE,
                    errorMessage: JSON.stringify({ missing: [...problems.values()] }),
                },
            });
            await client.sequenceEnrollment.update({
                where: { id: run.enrollmentId },
                data: { status: "MANUAL_REVIEW", lastRunAt: now, nextRunAt: null },
            });
            return { runId: run.id, status: TOKENS_HELD_STATUS, errorCode: TOKENS_HELD_CODE };
        }

        // Deterministic pre-send gate on the composed text (before tracking, pixel and footer). A sender's
        // approval of a held email is the human decision, so a run approved after seeing its warnings is not checked again.
        if (!safetyReviewed) {
            const held = await this.safetyHold(run, lead, resolvedSubject.text, resolvedBody.text);
            if (held) {
                await client.sequenceStepRun.update({
                    where: { id: run.id },
                    data: { status: TOKENS_HELD_STATUS, completedAt: now, errorCode: TOKENS_HELD_CODE, errorMessage: JSON.stringify({ missing: [], safety: held }) },
                });
                await client.sequenceEnrollment.update({
                    where: { id: run.enrollmentId },
                    data: { status: "MANUAL_REVIEW", lastRunAt: now, nextRunAt: null },
                });
                return { runId: run.id, status: TOKENS_HELD_STATUS, errorCode: TOKENS_HELD_CODE };
            }
        }

        const result = await emailService.sendEmail(lead.email, resolvedSubject.text, resolvedBody.text, {
            teamId: run.teamId,
            leadId: run.leadId,
            campaignId: run.campaignId,
            userId: run.enrollment?.campaign?.ownerId,
            mailboxId: run.mailboxId || undefined,
            trackingId: run.id,
            resendOnly: Boolean(run.failedAt),
            // Stable across RETRY_SCHEDULED re-attempts of this same run - guards
            // against a real duplicate send if a prior attempt actually reached
            // Resend but failed before we recorded success (see resendMailboxService.ts).
            idempotencyKey: `sequence_step_run_${run.id}_send`,
        });

        if (!result.success) {
            if (result.error === "GROWTH_CAP" || result.error === "MAILBOX_REPUTATION_HOLD" || result.error === "TEAM_SENDING_HOLD" || result.error === "POSTAL_ADDRESS_NOT_SET") {
                const retryAt = new Date(now.getTime() + 30 * 60_000);
                if (result.error === "GROWTH_CAP") retryAt.setHours(24, 0, 0, 0);
                await client.sequenceStepRun.update({ where: { id: run.id }, data: {
                    status: "RETRY_SCHEDULED", scheduledAt: retryAt, attemptCount: { decrement: 1 },
                } });
                return { runId: run.id, status: "RETRY_SCHEDULED", reason: result.error, retryAt };
            }
            if (result.error === "ACCOUNT_REPLY_COOLDOWN" && result.retryAt) {
                await client.sequenceStepRun.update({ where: { id: run.id }, data: {
                    status: "SCHEDULED", scheduledAt: result.retryAt, attemptCount: { decrement: 1 },
                    errorCode: safetyReviewed || approved ? run.errorCode : "ACCOUNT_REPLY_COOLDOWN",
                    errorMessage: safetyReviewed || approved ? run.errorMessage : "Another contact at this account replied recently.",
                } });
                return { runId: run.id, status: "SCHEDULED", reason: "account_reply_cooldown", retryAt: result.retryAt };
            }
            // Once attempts have exhausted the idempotency-safe window, stop retrying even
            // if the error itself looks transient - retrying further risks a genuine
            // duplicate send against the same (now stale) idempotency key.
            const retryable = this.isRetryableEmailError(result.error) && (run.attemptCount ?? 0) < MAX_EMAIL_SEND_ATTEMPTS;
            const errorCode = retryable ? "EMAIL_RETRYABLE" : this.isRetryableEmailError(result.error) ? "EMAIL_RETRY_LIMIT_EXCEEDED" : "EMAIL_SEND_FAILED";
            await this.failRun(run.id, errorCode, `${safetyReviewed ? SAFETY_APPROVED_MARKER : approved ? TOKENS_APPROVED_MARKER : ""}${result.error || "Email send failed."}`, retryable, now,
                // The retry must use the mailbox that may have sent it: from another one it would be a second copy.
                result.unconfirmedMailboxId ? { mailboxId: result.unconfirmedMailboxId, failedAt: run.failedAt ?? now } : {});
            return { runId: run.id, status: retryable ? "RETRY_SCHEDULED" : "FAILED" };
        }

        const email = result.providerId
            ? await client.email.findFirst({ where: { providerId: result.providerId, leadId: run.leadId } })
            : await client.email.findFirst({ where: { leadId: run.leadId, campaignId: run.campaignId }, orderBy: { createdAt: "desc" } });

        await client.sequenceStepRun.update({
            where: { id: run.id },
            data: {
                status: "SENT",
                completedAt: now,
                providerMessageId: result.providerId,
                emailId: email?.id,
                errorCode: null,
                errorMessage: null,
            },
        });

        try {
            await advanceLeadAfterEmailSent(prisma, {
                leadId: run.leadId,
                teamId: run.teamId,
                campaignId: run.campaignId,
                emailId: email?.id,
            });
        } catch {
            // Lead stage advancement is best-effort - the send itself already succeeded.
        }

        try {
            const { OutboxService } = await import("@/lib/outboxService");
            await OutboxService.publishEvent({
                teamId: run.teamId,
                eventType: "SEQUENCE_STEP_COMPLETED",
                aggregateType: "SequenceStepRun",
                aggregateId: run.id,
                payload: {
                    enrollmentId: run.enrollmentId,
                    sequenceId: run.enrollment?.sequenceId,
                    leadId: run.leadId,
                    providerId: result.providerId,
                },
                idempotencyKey: `sequence_step_run_${run.id}_completed`,
            });
        } catch {
            // Outbox event emission is resilient
        }

        await this.scheduleNextStep(run, now);
        return { runId: run.id, status: "SENT", providerMessageId: result.providerId };
    }

    private static async executeWhatsAppRun(run: any, lead: any, now: Date) {
        const client = db();

        if (!lead?.phone) {
            await this.failRun(run.id, "MISSING_PHONE", "Lead has no phone number.", false, now);
            return { runId: run.id, status: "FAILED", errorCode: "MISSING_PHONE" };
        }

        // Consent revocation is a terminal condition for this step only - it doesn't
        // exit the whole enrollment, since other steps (e.g. email) may still be valid.
        if (!lead.whatsappConsent) {
            await client.sequenceStepRun.update({
                where: { id: run.id },
                data: { status: "SKIPPED_NO_CONSENT", completedAt: now, errorCode: "NO_WHATSAPP_CONSENT" },
            });
            await this.scheduleNextStep(run, now);
            return { runId: run.id, status: "SKIPPED_NO_CONSENT" };
        }

        const consent = await ConsentService.validateConsent(run.leadId, "WHATSAPP");
        if (!consent.hasConsent) {
            await client.sequenceStepRun.update({
                where: { id: run.id },
                data: { status: "SKIPPED_NO_CONSENT", completedAt: now, errorCode: "NO_WHATSAPP_CONSENT" },
            });
            await this.scheduleNextStep(run, now);
            return { runId: run.id, status: "SKIPPED_NO_CONSENT" };
        }

        // DPDP send gate (team setting, off by default). Covers the template path below too, which is only reached from here.
        const dpdp = await checkSendGate({ leadId: run.leadId, teamId: run.teamId, channel: "WHATSAPP" });
        if (!dpdp.allowed) {
            await client.sequenceStepRun.update({
                where: { id: run.id },
                data: { status: "SKIPPED_NO_CONSENT", completedAt: now, errorCode: "NO_LAWFUL_BASIS", errorMessage: dpdp.reason },
            });
            await this.scheduleNextStep(run, now);
            return { runId: run.id, status: "SKIPPED_NO_CONSENT" };
        }

        const templateName = typeof run.step?.whatsappTemplateName === "string" ? run.step.whatsappTemplateName.trim() : "";
        if (templateName) return this.executeWhatsAppTemplateRun(run, lead, templateName, now);

        const message = typeof run.step?.body === "string" && run.step.body.trim() ? run.step.body.trim() : "";
        if (!message) {
            await this.failRun(run.id, "MISSING_BODY", "WhatsApp sequence step has no message.", false, now);
            return { runId: run.id, status: "FAILED", errorCode: "MISSING_BODY" };
        }

        const validation = await TemplateGuard.validateMessage(run.leadId, message, false);
        const wabaConfig = await getTeamWabaConfig(run.teamId);

        // No per-team WABA configured, or this send requires a pre-approved template
        // (first contact / outside the 24h window) which we don't manage automatically -
        // both cases fall back to a human rep sending the message manually.
        // A team that reviews WhatsApp sends gets the same hand-off: the rep sends it from the Inbox or the lead,
        // where the send goes through approval.
        const needsApproval = await whatsAppApprovalRequired(run.teamId);
        if (!wabaConfig || validation.requiresTemplate || needsApproval) {
            const assigneeId = await manualStepAssignee(run.teamId, run.enrollment?.campaign?.ownerId);
            if (assigneeId) {
                const { PipelineService } = await import("@/modules/analytics/service/PipelineService");
                await PipelineService.createTask({
                    teamId: run.teamId,
                    userId: assigneeId,
                    leadId: run.leadId,
                    title: `Send WhatsApp message to ${lead.name || lead.email || lead.phone}`,
                    description: !wabaConfig
                        ? `WhatsApp isn't automated for this team yet. Suggested message:\n\n${message}`
                        : needsApproval && !validation.requiresTemplate
                        ? `Your team reviews WhatsApp messages before they go out. Send this from the lead or the Inbox so it goes through approval. Suggested message:\n\n${message}`
                        : `This message requires an approved WhatsApp template (${validation.reason}). Suggested message:\n\n${message}`,
                    priority: "MEDIUM",
                    sequenceStepRunId: run.id,
                });
            }

            await client.sequenceStepRun.update({
                where: { id: run.id },
                data: { status: "AWAITING_MANUAL_REVIEW", completedAt: now },
            });
            await client.sequenceEnrollment.update({
                where: { id: run.enrollmentId },
                data: { status: "MANUAL_REVIEW", lastRunAt: now, nextRunAt: null },
            });
            return { runId: run.id, status: "AWAITING_MANUAL_REVIEW" };
        }

        let sent: { providerMessageId: string | null } | undefined;
        try {
            sent = await WhatsAppService.sendMessage(run.leadId, message, false, lead.phone, wabaConfig);
        } catch (error: any) {
            await this.failRun(run.id, "WHATSAPP_SEND_FAILED", error?.message || "WhatsApp send failed.", false, now);
            return { runId: run.id, status: "FAILED", errorCode: "WHATSAPP_SEND_FAILED" };
        }

        await TemplateGuard.recordMessageSent(run.leadId, message, false, sent?.providerMessageId);

        await client.sequenceStepRun.update({
            where: { id: run.id },
            data: { status: "SENT", completedAt: now, errorCode: null, errorMessage: null },
        });

        try {
            // Reuses the email-shaped transition action: the underlying state change
            // (NEW/COLD -> CONTACTED/WARM) is channel-agnostic outreach-sent logic.
            await advanceLeadAfterEmailSent(prisma, { leadId: run.leadId, teamId: run.teamId, campaignId: run.campaignId });
        } catch {
            // Lead stage advancement is best-effort - the send itself already succeeded.
        }

        await this.scheduleNextStep(run, now);
        return { runId: run.id, status: "SENT" };
    }

    // Creator funnel 5c-2: a WhatsApp step with an approved Meta template, sent automatically (consent
    // was checked by the caller). Anything that stops it - no WhatsApp Business account or id, a
    // template that isn't approved or doesn't fit, values that don't match its variables, a phone
    // number without a country code - skips just this step and carries on, so a nurture never
    // stalls on WhatsApp. The step's values are lead data and are never logged.
    private static async executeWhatsAppTemplateRun(run: any, lead: any, name: string, now: Date) {
        const client = db();
        const skip = async (errorCode: string, errorMessage: string) => {
            await client.sequenceStepRun.update({
                where: { id: run.id },
                data: { status: "SKIPPED_WHATSAPP", completedAt: now, errorCode, errorMessage },
            });
            await this.scheduleNextStep(run, now);
            return { runId: run.id, status: "SKIPPED_WHATSAPP", errorCode };
        };

        const language = typeof run.step?.whatsappTemplateLanguage === "string" ? run.step.whatsappTemplateLanguage.trim() : "";
        if (!language) return skip("WHATSAPP_TEMPLATE_NO_LANGUAGE", "The step has no template language.");
        const to = whatsappRecipient(lead.phone);
        if (!to) return skip("WHATSAPP_PHONE_NOT_INTERNATIONAL", "The lead's phone number has no country code.");
        const check = await checkTemplate(run.teamId, name, language);
        if (!check.ok) return skip(check.code, check.reason);
        const values = templateValues(run.step?.body, lead);
        if (values.length !== check.variables) {
            return skip("WHATSAPP_TEMPLATE_VALUES", `The template has ${check.variables} variable(s); the step gives ${values.length} value(s).`);
        }
        const wabaConfig = await getTeamWabaConfig(run.teamId);
        if (!wabaConfig) return skip("WHATSAPP_NOT_CONNECTED", "WhatsApp Business isn't connected.");

        let messageId: string | null;
        try {
            messageId = await WhatsAppService.sendTemplate(to, { name, language, values }, wabaConfig);
        } catch (error: any) {
            await this.failRun(run.id, "WHATSAPP_SEND_FAILED", error?.message || "WhatsApp send failed.", false, now);
            return { runId: run.id, status: "FAILED", errorCode: "WHATSAPP_SEND_FAILED" };
        }

        await TemplateGuard.recordMessageSent(run.leadId, `[template] ${name}`, true, messageId);
        await client.sequenceStepRun.update({
            where: { id: run.id },
            data: { status: "SENT", completedAt: now, errorCode: null, errorMessage: null, ...(messageId ? { providerMessageId: messageId } : {}) },
        });
        try {
            await advanceLeadAfterEmailSent(prisma, { leadId: run.leadId, teamId: run.teamId, campaignId: run.campaignId });
        } catch {
            // Lead stage advancement is best-effort - the send itself already succeeded.
        }
        await this.scheduleNextStep(run, now);
        return { runId: run.id, status: "SENT" };
    }

    // LinkedIn step types (LI_INVITE/LI_CHAT/LI_VISIT/LI_WITHDRAW/LI_VOICE, and the
    // legacy CHAT_MESSAGE/VISIT_PROFILE aliases): the underlying puppeteerRunner only
    // implements a "scrape" action today - every other action returns "not implemented"
    // (see apps/api/src/linkedin/puppeteerRunner.ts). Rather than let these steps fail
    // outright (UNSUPPORTED_STEP_TYPE), hand them to a human rep as a task - same
    // fallback shape as executeWhatsAppRun's no-WABA-configured path - so a saved
    // LinkedIn step in the sequence builder is actually actionable, not silently dead.
    private static async executeLinkedInRun(run: any, lead: any, now: Date) {
        const client = db();

        if (!lead?.linkedIn) {
            await this.failRun(run.id, "MISSING_LINKEDIN_URL", "Lead has no LinkedIn profile URL.", false, now);
            return { runId: run.id, status: "FAILED", errorCode: "MISSING_LINKEDIN_URL" };
        }

        const assigneeId = await manualStepAssignee(run.teamId, run.enrollment?.campaign?.ownerId);
        if (assigneeId) {
            const { PipelineService } = await import("@/modules/analytics/service/PipelineService");
            const actionLabel = findLinkedInActionLabel(run.step?.stepType);
            const message = run.step?.body ? resolveMessageTokens(run.step.body, lead).text : "";
            await PipelineService.createTask({
                teamId: run.teamId,
                userId: assigneeId,
                leadId: run.leadId,
                title: `LinkedIn: ${actionLabel} for ${lead.fullName || lead.email || lead.linkedIn}`,
                description: message
                    ? `${actionLabel}. Suggested message:\n\n${message}`
                    : `${actionLabel} on ${lead.linkedIn}`,
                priority: "MEDIUM",
                sequenceStepRunId: run.id,
            });
        }

        await client.sequenceStepRun.update({
            where: { id: run.id },
            data: { status: "AWAITING_MANUAL_REVIEW", completedAt: now },
        });
        await client.sequenceEnrollment.update({
            where: { id: run.enrollmentId },
            data: { status: "MANUAL_REVIEW", lastRunAt: now, nextRunAt: null },
        });
        return { runId: run.id, status: "AWAITING_MANUAL_REVIEW" };
    }

    // CALL steps have no automated dialer (CallerService is a human-handoff queue,
    // not an outbound calling engine) - every call step queues the lead for a human
    // rep via the same coordination queue the HOT-score auto-promotion uses.
    private static async executeCallRun(run: any, lead: any, now: Date) {
        const client = db();

        if (!lead?.phone) {
            await this.failRun(run.id, "MISSING_PHONE", "Lead has no phone number.", false, now);
            return { runId: run.id, status: "FAILED", errorCode: "MISSING_PHONE" };
        }

        const { CallerService } = await import("@/modules/caller/CallerService");
        await CallerService.ensureQueueEntry(run.leadId);

        await client.sequenceStepRun.update({
            where: { id: run.id },
            data: { status: "AWAITING_MANUAL_REVIEW", completedAt: now },
        });
        await client.sequenceEnrollment.update({
            where: { id: run.enrollmentId },
            data: { status: "MANUAL_REVIEW", lastRunAt: now, nextRunAt: null },
        });
        return { runId: run.id, status: "AWAITING_MANUAL_REVIEW" };
    }

    private static isRetryableEmailError(error?: string) {
        const normalized = normalize(error);
        return normalized.includes("daily send limit")
            || normalized.includes("mailbox throttle")
            || normalized.includes("rate limit")
            || normalized.includes("temporar")
            || normalized.includes("try again");
    }

    private static async failRun(runId: string, errorCode: string, errorMessage: string, retryable: boolean, now: Date, unconfirmed: { mailboxId?: string; failedAt?: Date } = {}) {
        const retryAt = retryable ? new Date(now.getTime() + 60 * 60 * 1000) : null;
        await db().sequenceStepRun.update({
            where: { id: runId },
            data: {
                status: retryable ? "RETRY_SCHEDULED" : "FAILED",
                scheduledAt: retryAt ?? undefined,
                failedAt: retryable ? undefined : now,
                errorCode,
                errorMessage,
                ...unconfirmed,
            },
        });
    }

    private static async exitEnrollment(run: any, errorCode: string, now: Date) {
        const client = db();
        await client.sequenceStepRun.update({
            where: { id: run.id },
            data: { status: "SKIPPED_EXITED", completedAt: now, errorCode },
        });
        await client.sequenceEnrollment.update({
            where: { id: run.enrollmentId },
            data: { status: "EXITED", completedAt: now, cancelledAt: now, nextRunAt: null, exitReason: errorCode.replace(/^EXIT_/, "").toLowerCase() },
        });
    }

    // Explicitly exits every live enrollment of one lead, e.g. when a rep marks a reply's
    // outcome in the Action Inbox. exitReason(lead) can't be relied on there: an outcome
    // like LOST moves the lead off the "replied" status that was stopping it, and
    // pre-created runs only re-check exitReason before sending.
    static async stopEnrollmentsForLead(
        teamId: string, leadId: string, errorCode: string, now = new Date(),
        client: Pick<SequencePrisma, "sequenceEnrollment" | "sequenceStepRun" | "task"> = db(),
    ) {
        const stopped = await client.sequenceEnrollment.updateMany({
            where: { teamId, leadId, status: { in: ["ACTIVE", "SCHEDULING", "MANUAL_REVIEW"] } },
            data: { status: "EXITED", completedAt: now, cancelledAt: now, nextRunAt: null, exitReason: errorCode.replace(/^EXIT_/, "").toLowerCase() },
        });
        // Includes held emails and steps waiting on a person (LinkedIn, hand-sent WhatsApp); their tasks close too, so
        // nobody is asked to contact this lead.
        await client.sequenceStepRun.updateMany({
            where: { teamId, leadId, status: { in: [...RUN_DUE_STATUSES, "AWAITING_MANUAL_REVIEW", TOKENS_HELD_STATUS] } },
            data: { status: "SKIPPED_EXITED", completedAt: now, errorCode },
        });
        await client.task.updateMany({
            where: { teamId, leadId, sequenceStepRunId: { not: null }, status: "TODO" },
            data: { status: "DONE" },
        });
        return { stopped: stopped.count };
    }

    // A person finished a step the sequence handed to them (a LinkedIn step, a WhatsApp message
    // sent by hand), so the sequence moves on to its next step. Taking the enrollment out of
    // MANUAL_REVIEW is the lock: a second call finds nothing to take, and an enrollment that has
    // exited since (a reply, a manual stop) is left exited.
    static async completeManualRun(teamId: string, runId: string, now = new Date()) {
        const client = db();
        const run = await client.sequenceStepRun.findFirst({
            where: { id: runId, teamId, status: "AWAITING_MANUAL_REVIEW" },
            include: { step: true, enrollment: { include: { lead: true, sequence: true } } },
        });
        if (!run) return { resumed: false };

        const leaveReason = exitReason(run.enrollment?.lead);
        const exiting = Boolean(leaveReason);
        const taken = await client.sequenceEnrollment.updateMany({
            where: { id: run.enrollmentId, teamId, status: "MANUAL_REVIEW" },
            data: exiting
                ? { status: "EXITED", completedAt: now, cancelledAt: now, nextRunAt: null, exitReason: leaveReason }
                : { status: "SCHEDULING" },
        });
        const resuming = taken.count === 1 && !exiting;

        try {
            const closed = await client.sequenceStepRun.updateMany({
                where: { id: run.id, teamId, status: "AWAITING_MANUAL_REVIEW" },
                data: { status: "COMPLETED" },
            });
            // Nothing closed means a stop got there first: there is no next step to schedule.
            if (resuming && closed.count) await this.scheduleNextStep(run, now, undefined, true);
        } catch (error) {
            // Put both back so marking the step done again retries, instead of leaving the enrollment mid-way.
            if (resuming) {
                await client.sequenceEnrollment.updateMany({
                    where: { id: run.enrollmentId, teamId, status: "SCHEDULING" },
                    data: { status: "MANUAL_REVIEW" },
                });
                await client.sequenceStepRun.updateMany({
                    where: { id: run.id, teamId, status: "COMPLETED" },
                    data: { status: "AWAITING_MANUAL_REVIEW" },
                });
            }
            throw error;
        }

        // The step is closed wherever it was marked done, so its task goes too.
        await prisma.task.updateMany({
            where: { teamId, sequenceStepRunId: run.id, status: "TODO" },
            data: { status: "DONE" },
        });
        return { resumed: resuming };
    }

    // The sender approved sending a held email with the suggested fallbacks (for example "there" for a missing
    // first name). Only possible when every missing field has a suggestion; a mistyped field or a missing custom
    // property has to be fixed on the contact or in the step instead.
    static async approveTokenFallbacks(teamId: string, runId: string, now = new Date()) {
        const client = db();
        const run = await client.sequenceStepRun.findFirst({ where: { id: runId, teamId, status: TOKENS_HELD_STATUS, enrollment: { status: "MANUAL_REVIEW" } } });
        if (!run) return { approved: false as const, reason: "NOT_WAITING" as const };

        let missing: MissingToken[] = [];
        let heldForSafety = false;
        try {
            const held = JSON.parse(run.errorMessage || "{}");
            missing = held.missing ?? [];
            heldForSafety = Array.isArray(held.safety) && held.safety.length > 0;
        } catch {
            missing = [];
        }
        const stuck = missing.filter((m) => m.reason === "unknown" || m.suggestedFallback === null);
        if (stuck.length > 0) return { approved: false as const, reason: "NEEDS_FIX" as const, tokens: stuck.map((m) => m.token) };

        const taken = await client.sequenceStepRun.updateMany({
            where: { id: run.id, teamId, status: TOKENS_HELD_STATUS },
            data: { status: "SCHEDULED", scheduledAt: now, errorCode: heldForSafety ? SAFETY_APPROVED_CODE : TOKENS_APPROVED_CODE, errorMessage: null, completedAt: null },
        });
        if (taken.count !== 1) return { approved: false as const, reason: "NOT_WAITING" as const };
        await client.sequenceEnrollment.updateMany({
            where: { id: run.enrollmentId, teamId, status: "MANUAL_REVIEW" },
            data: { status: "SCHEDULING" },
        });
        return { approved: true as const };
    }

    // The sender fixed the contact or the step and wants the held email checked again. No approval is given: if a
    // field is still missing the email is held again with the current list.
    static async retryHeldTokens(teamId: string, runId: string, now = new Date()) {
        const client = db();
        // An enrollment that was stopped meanwhile (a reply, a manual stop) must not send this follow-up.
        const run = await client.sequenceStepRun.findFirst({ where: { id: runId, teamId, status: TOKENS_HELD_STATUS, enrollment: { status: "MANUAL_REVIEW" } } });
        if (!run) return { retried: false as const };
        const taken = await client.sequenceStepRun.updateMany({
            where: { id: run.id, teamId, status: TOKENS_HELD_STATUS },
            data: { status: "SCHEDULED", scheduledAt: now, errorCode: null, errorMessage: null, completedAt: null },
        });
        if (taken.count !== 1) return { retried: false as const };
        await client.sequenceEnrollment.updateMany({
            where: { id: run.enrollmentId, teamId, status: "MANUAL_REVIEW" },
            data: { status: "SCHEDULING" },
        });
        return { retried: true as const };
    }

    // LinkedIn steps waiting on this person, for the list in the browser extension.
    static async listDueLinkedInSteps(teamId: string, userId: string, queue?: DueQueue) {
        const client = db();
        const query = {
            // Other people's steps and other channels are left out here; the checks below decide the rest.
            where: {
                teamId,
                status: "AWAITING_MANUAL_REVIEW",
                step: { stepType: savedAs(LINKEDIN_STEP_TYPES) },
                enrollment: { status: "MANUAL_REVIEW", OR: [{ campaignId: null }, { campaign: { ownerId: null } }, { campaign: { ownerId: userId } }] },
            } satisfies Prisma.SequenceStepRunWhereInput,
            include: {
                step: true,
                lead: {
                    select: {
                        id: true, fullName: true, email: true, company: true, linkedIn: true,
                        jobTitle: true, location: true, customFields: true, status: true, pipelineState: true,
                    } satisfies Prisma.LeadSelect,
                },
                enrollment: { select: { createdAt: true, campaign: { select: { ownerId: true } }, sequence: { select: { name: true } } } },
            },
            orderBy: [{ completedAt: "asc" }, { id: "asc" }],
            take: 200,
        };
        // Most waiting rows may belong to other channels or people, or be held by the weekly limit, so read on
        // until the list is full.
        const open: any[] = [];
        let invites = 0;
        let finished = false;
        for (let page = 0; page < MAX_DUE_PAGES && open.length <= 200 && !finished; page++) {
            const rows = await client.sequenceStepRun.findMany({ ...query, skip: page * query.take });
            for (const run of rows) {
                if (!LINKEDIN_STEP_TYPES.has(stepType(run.step)) || !run.lead?.linkedIn) continue;
                if (!isLinkedInStepFor(run, userId) || linkedInStopReason(run.lead)) continue;
                if (emailBounced(run.lead) && await repliedSince(client, run.lead.id, run.enrollment?.createdAt)) continue;
                if (queue && linkedInKind(run.step.stepType) === "invite") {
                    if (invites >= queue.inviteSlots) { queue.heldRunIds.push(run.id); continue; }
                    invites++;
                }
                open.push(run);
            }
            finished = rows.length < query.take;
        }
        if (queue) queue.truncated = !finished || open.length > 200;
        const shown = open.slice(0, 200);
        const unaccepted = await this.invitesNotAccepted(teamId, userId, shown.filter((run: any) => linkedInKind(run.step.stepType) === "message"));
        return shown
            .map((run: any) => {
                const filled = resolveMessageTokens(typeof run.step.body === "string" ? run.step.body : "", run.lead);
                return {
                runId: run.id as string,
                leadId: run.lead.id as string,
                name: (run.lead.fullName || run.lead.email || "") as string,
                company: (run.lead.company || "") as string,
                profileUrl: run.lead.linkedIn as string,
                action: findLinkedInActionLabel(run.step.stepType),
                message: filled.text,
                missingFields: filled.missing.map((entry) => entry.token),
                kind: linkedInKind(run.step.stepType),
                // Set on a message step whose invitation isn't recorded as accepted: when it was sent.
                invitedAt: unaccepted.get(run.enrollmentId) ?? null,
                canDraft: linkedInDraftKind(run.step.stepType) !== null,
                sequence: (run.enrollment?.sequence?.name || "") as string,
                waitingSince: run.completedAt as Date | null,
                };
            });
    }

    // For message steps whose sequence sent an invitation first: when it was sent, for the enrollments
    // where nobody has recorded that it was accepted. A message can't be sent before that.
    private static async invitesNotAccepted(teamId: string, userId: string, runs: any[]) {
        const result = new Map<string, Date>();
        if (!runs.length) return result;
        const invites = await db().sequenceStepRun.findMany({
            where: { teamId, enrollmentId: { in: runs.map((run) => run.enrollmentId) }, status: "COMPLETED", step: { stepType: savedAs(new Set(["li_invite"])) } },
            // Oldest first, so the latest invitation of an enrollment is the one kept.
            orderBy: { updatedAt: "asc" },
            select: { enrollmentId: true, leadId: true, updatedAt: true },
        });
        if (!invites.length) return result;
        const accepted = await prisma.leadActivity.findMany({
            where: { createdBy: userId, type: "LINKEDIN_INVITE_ACCEPTED", leadId: { in: invites.map((run: any) => run.leadId) } },
            select: { leadId: true },
        });
        const connected = new Set(accepted.map((row) => row.leadId));
        for (const run of invites) if (!connected.has(run.leadId)) result.set(run.enrollmentId, run.updatedAt);
        return result;
    }

    // One LinkedIn step still waiting on this person, or null: the same steps the list shows them.
    // Other manual steps (a WhatsApp message sent by hand) are not the extension's to close.
    static async findDueLinkedInStep(teamId: string, runId: string, userId: string) {
        const run = await db().sequenceStepRun.findFirst({
            where: { id: runId, teamId, status: "AWAITING_MANUAL_REVIEW" },
            select: {
                leadId: true,
                step: { select: { stepType: true } },
                lead: { select: { status: true, pipelineState: true } satisfies Prisma.LeadSelect },
                enrollment: { select: { createdAt: true, campaign: { select: { ownerId: true } } } },
            },
        });
        if (!run || !LINKEDIN_STEP_TYPES.has(stepType(run.step)) || !isLinkedInStepFor(run, userId)) return null;
        if (run.lead && linkedInStopReason(run.lead)) return null;
        if (emailBounced(run.lead) && await repliedSince(db(), run.leadId, run.enrollment?.createdAt)) return null;
        return {
            leadId: run.leadId as string | null,
            action: findLinkedInActionLabel(run.step.stepType),
            reachesPerson: LINKEDIN_OUTREACH_STEP_TYPES.has(stepType(run.step)),
            kind: linkedInKind(run.step.stepType),
            draftKind: linkedInDraftKind(run.step.stepType),
        };
    }

    // The extension's "LinkedIn outreach done" for a lead: every sequence waiting on a LinkedIn
    // step for that lead moves on.
    static async completeLinkedInRunsForLead(teamId: string, leadId: string, now = new Date()) {
        const client = db();
        const waiting = await client.sequenceStepRun.findMany({
            where: { teamId, leadId, status: "AWAITING_MANUAL_REVIEW" },
            select: { id: true, step: { select: { stepType: true } } },
        });
        const runIds: string[] = waiting
            .filter((run: any) => LINKEDIN_STEP_TYPES.has(stepType(run.step)))
            .map((run: any) => run.id);

        let resumed = 0;
        for (const runId of runIds) {
            if ((await this.completeManualRun(teamId, runId, now)).resumed) resumed++;
        }
        return { resumed };
    }

    // Follows this sequence's SequenceEdge graph from currentStep to find what runs next.
    // `handle` ("yes"/"no") only applies right after a CONDITION step; every other step type
    // (and a condition outcome with no matching branch configured) uses the "default" edge.
    // A sequence with zero edges at all falls back to legacy stepOrder traversal, so
    // pre-existing sequences keep running unchanged until someone authors real edges for them.
    private static async resolveNextStep(sequenceId: string, currentStep: any, handle?: "yes" | "no") {
        const client = db();
        const hasAnyEdges = (await client.sequenceEdge.count({ where: { sequenceId } })) > 0;
        if (!hasAnyEdges) {
            return client.sequenceStep.findFirst({
                where: { sequenceId, status: "ACTIVE", stepOrder: { gt: currentStep.stepOrder } },
                orderBy: { stepOrder: "asc" },
            });
        }

        let fromStepId = currentStep.id;
        let preferredHandle = handle;
        for (let hop = 0; hop < 50; hop++) {
            const edge =
                (preferredHandle && await client.sequenceEdge.findFirst({ where: { sourceStepId: fromStepId, sourceHandle: preferredHandle } })) ||
                (await client.sequenceEdge.findFirst({ where: { sourceStepId: fromStepId, sourceHandle: "default" } }));
            if (!edge) return null;
            const step = await client.sequenceStep.findUnique({ where: { id: edge.targetStepId } });
            if (!step) return null;
            if (step.status === "ACTIVE") return step;
            // Target step has been deactivated - skip transparently to whatever follows it.
            fromStepId = step.id;
            preferredHandle = undefined;
        }
        return null;
    }

    // `claimed` is set when the caller holds the enrollment as SCHEDULING: it is then only moved on if it still is,
    // so a stop that arrives in the meantime stays in force.
    private static async scheduleNextStep(run: any, now: Date, handle?: "yes" | "no", claimed = false) {
        const client = db();
        const enrollment = run.enrollment || await client.sequenceEnrollment.findUnique({
            where: { id: run.enrollmentId },
            include: { sequence: true },
        });
        const currentStep = run.step || await client.sequenceStep.findUnique({ where: { id: run.sequenceStepId } });
        const nextStep = await this.resolveNextStep(enrollment.sequenceId, currentStep, handle);

        const moveOn = async (data: Record<string, unknown>) => {
            if (!claimed) return Boolean(await client.sequenceEnrollment.update({ where: { id: enrollment.id }, data }));
            return (await client.sequenceEnrollment.updateMany({ where: { id: enrollment.id, status: "SCHEDULING" }, data })).count > 0;
        };

        if (!nextStep) {
            await moveOn({
                status: "COMPLETED",
                currentStepOrder: currentStep.stepOrder,
                lastRunAt: now,
                nextRunAt: null,
                completedAt: now,
            });
            return;
        }

        const scheduledAt = computeScheduledAt(now, nextStep, enrollment.sequence?.timezone);
        const existing = await client.sequenceStepRun.findFirst({
            where: {
                enrollmentId: enrollment.id,
                sequenceStepId: nextStep.id,
                status: { in: [...RUN_DUE_STATUSES, "RUNNING", ...RUN_SUCCESS_STATUSES] },
            },
        });

        if (!existing) {
            await client.sequenceStepRun.create({
                data: {
                    teamId: enrollment.teamId,
                    enrollmentId: enrollment.id,
                    sequenceStepId: nextStep.id,
                    mailboxId: enrollment.mailboxId,
                    leadId: enrollment.leadId,
                    campaignId: enrollment.campaignId,
                    status: "SCHEDULED",
                    scheduledAt,
                },
            });
        }

        const moved = await moveOn({
            status: "ACTIVE",
            currentStepOrder: currentStep.stepOrder,
            lastRunAt: now,
            nextRunAt: scheduledAt,
        });
        if (!moved) {
            await client.sequenceStepRun.updateMany({
                where: { enrollmentId: enrollment.id, sequenceStepId: nextStep.id, status: "SCHEDULED" },
                data: { status: "SKIPPED_EXITED", completedAt: now },
            });
        }
    }
}
