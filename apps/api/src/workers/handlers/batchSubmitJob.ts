import { JobQueue } from "@/lib/queue";

const MINUTE_MS = 60_000;

/**
 * Plans the job that writes a BATCH campaign's emails, 30 to 90 seconds from now. The key names the minute it runs in,
 * so many asks at once make one job, and a later ask, such as a second Start, makes a new one. An extra job is harmless:
 * it finds every lead in a batch already.
 */
export async function queueBatchSubmit(campaignId: string, teamId: string) {
    const minute = Math.floor((Date.now() + 1.5 * MINUTE_MS) / MINUTE_MS);
    await JobQueue.enqueue(
        "EMAIL_DRAFT_BATCH_SUBMIT",
        { campaignId, teamId },
        { teamId, processAt: new Date(minute * MINUTE_MS), idempotencyKey: `batch_submit_${campaignId}_${minute}` }
    );
}
