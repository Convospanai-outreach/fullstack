import { prisma } from "@/lib/db";
import { JOB_STATUS, JobPayload, JobQueue, type JobType } from "@/lib/queue";
import { logger } from "@/lib/logger";
import { submitBatch, pollBatch } from "@/lib/ai/batchDraftService";
import { queueBatchSubmit } from "./batchSubmitJob";

const POLL_BACKOFF_MS = [5, 15, 30, 60].map((minutes) => minutes * 60 * 1000);
/** The provider ends a batch within 24 hours; after the first hour this asks once an hour. */
const MAX_POLL_ATTEMPTS = 28;

/** One email per lead and campaign: a retry of the submit can find a lead Pass that got its own job the first time. */
const sendKey = (campaignId: string, leadId: string) => `batch_email_${campaignId}_${leadId}`;

/** Jobs of this type that wait or run, for one campaign or batch. */
const openJobs = (teamId: string, type: JobType, key: "campaignId" | "batchId", id: string) =>
    prisma.job.count({
        where: { teamId, type, payload: { path: [key], equals: id }, status: { in: [JOB_STATUS.QUEUED, JOB_STATUS.PENDING, JOB_STATUS.RUNNING, JOB_STATUS.PROCESSING] } },
    });

/** True while a look-up of the campaign can still end, or another submit of it runs. A look-up that failed for good is not waited for. */
async function mustWait(campaignId: string, teamId: string) {
    const [lookUps, submits] = await Promise.all([
        openJobs(teamId, "lead_enrichment", "campaignId", campaignId),
        prisma.job.count({ where: { teamId, type: "EMAIL_DRAFT_BATCH_SUBMIT", payload: { path: ["campaignId"], equals: campaignId }, status: JOB_STATUS.RUNNING } }),
    ]);
    // This job is one of the running submits.
    return lookUps > 0 || submits > 1;
}

export async function handleEmailDraftBatchSubmit(payload: JobPayload) {
    const { campaignId, teamId } = payload;
    if (!campaignId || !teamId) {
        throw new Error("EMAIL_DRAFT_BATCH_SUBMIT payload is missing campaignId/teamId");
    }

    if (await mustWait(campaignId, teamId)) {
        await queueBatchSubmit(campaignId, teamId);
        return { deferred: true };
    }

    const { batchId, heldLeadIds } = await submitBatch(campaignId, teamId);

    // A lead the lead check holds gets a normal send job: it waits at the gate and writes its draft once the lead is Pass.
    for (const leadId of heldLeadIds) {
        await JobQueue.enqueue("email_sending", { leadId, campaignId, teamId }, { teamId, idempotencyKey: sendKey(campaignId, leadId) });
    }

    // Every paid batch without a reader, not only the new one: a submit or a poll that failed for good leaves one behind.
    const unread = await prisma.aiDraftBatch.findMany({ where: { campaignId, status: { not: "completed" } }, select: { id: true } });
    for (const batch of unread) {
        if ((await openJobs(teamId, "EMAIL_DRAFT_BATCH_POLL", "batchId", batch.id)) > 0) continue;
        await JobQueue.enqueue(
            "EMAIL_DRAFT_BATCH_POLL",
            { campaignId, teamId, batchId: batch.id },
            { processAt: new Date(Date.now() + POLL_BACKOFF_MS[0]), teamId }
        );
    }

    return { batchId };
}

export async function handleEmailDraftBatchPoll(payload: JobPayload) {
    const { campaignId, teamId, batchId } = payload;
    if (!campaignId || !teamId || !batchId) {
        throw new Error("EMAIL_DRAFT_BATCH_POLL payload is missing campaignId/teamId/batchId");
    }

    const { ready } = await pollBatch(batchId);

    if (!ready) {
        const batch = await prisma.aiDraftBatch.findUnique({ where: { id: batchId } });
        const attempt = batch?.pollAttempts ?? 0;
        if (attempt >= MAX_POLL_ATTEMPTS) {
            logger.error(`[BatchDraft] Batch ${batchId} for campaign ${campaignId} did not complete after ${attempt} polls - giving up`);
            throw new Error(`AiDraftBatch ${batchId} did not complete within the polling window`);
        }
        const delay = POLL_BACKOFF_MS[Math.min(attempt, POLL_BACKOFF_MS.length - 1)];
        await JobQueue.enqueue(
            "EMAIL_DRAFT_BATCH_POLL",
            { campaignId, teamId, batchId },
            { processAt: new Date(Date.now() + delay), teamId }
        );
        return { deferred: true, nextPollInMs: delay };
    }

    const items = await prisma.aiDraftBatchItem.findMany({ where: { batchId } });

    for (const item of items) {
        const jobPayload: JobPayload = {
            leadId: item.leadId,
            campaignId,
            teamId,
            ...(item.status === "succeeded" ? { precomputedDraft: { subject: item.subject, body: item.body } } : {}),
        };
        await JobQueue.enqueue("email_sending", jobPayload, {
            teamId,
            idempotencyKey: sendKey(campaignId, item.leadId),
        });
    }

    logger.info(`[BatchDraft] Batch ${batchId} for campaign ${campaignId} completed - enqueued ${items.length} send jobs`);

    return { batchId, itemsProcessed: items.length };
}
