import { prisma } from "@/lib/db";
import { JobQueue } from "@/lib/queue";
import { logger, logWorker } from "@/lib/logger";
import { queueBatchSubmit } from "./batchSubmitJob";

/**
 * Campaign execution worker
 * Orchestrates the entire campaign workflow for all leads
 */
export async function executeCampaign(campaignId: string, userId?: string, teamId?: string) {
    // Fetch campaign with leads
    const campaign = await prisma.campaign.findUnique({
        where: { id: campaignId },
        include: { leadList: true },
    });

    if (!campaign) {
        throw new Error(`Campaign ${campaignId} not found`);
    }

    // teamId is caller-supplied (from whoever enqueued this job - including
    // the generic POST /api/jobs endpoint, which accepts arbitrary
    // campaignId with no ownership check of its own) - re-verify the
    // campaign actually belongs to that team before activating it and
    // cascading real enrichment jobs/outbound email against its leads.
    if (teamId && campaign.teamId && campaign.teamId !== teamId) {
        throw new Error(`Campaign ${campaignId} does not belong to team ${teamId}`);
    }

    // Fallback: If userId not passed (e.g. older jobs), use campaign owner
    const effectiveUserId = userId || campaign.ownerId;

    // A lead that has an email of this campaign, sent or a draft, does not get a second one.
    const written = await prisma.email.findMany({ where: { campaignId }, select: { leadId: true }, distinct: ["leadId"] });
    const hasEmail = new Set(written.map((email) => email.leadId));
    const leads = campaign.leadList.filter((lead) => !hasEmail.has(lead.id));

    logWorker(campaignId, "CAMPAIGN_EXECUTION_START", {
        name: campaign.name,
        leadCount: leads.length,
        teamId: campaign.teamId
    });

    // Enqueue enrichment jobs for each lead
    const enrichmentJobs = [];
    for (const lead of leads) {
        const job = await JobQueue.enqueue(
            "lead_enrichment",
            {
                leadId: lead.id,
                campaignId: campaign.id,
                userId: effectiveUserId ?? undefined,
                teamId: campaign.teamId ?? undefined,
            },
            {
                priority: 1,
                teamId: (campaign.teamId as string) ?? undefined,
                idempotencyKey: `enrich_${campaign.id}_${lead.id}` // Idempotency Key
            }
        );
        enrichmentJobs.push(job.id);
    }

    await prisma.campaign.update({
        where: { id: campaignId },
        data: { status: "active" },
    });

    // BATCH mode: one job writes all emails together. It waits until no look-up of the campaign is open.
    if (campaign.draftGenerationMode === "BATCH" && campaign.teamId && leads.length > 0) {
        await queueBatchSubmit(campaignId, campaign.teamId);
    }

    // Trigger Webhook
    if (campaign.teamId) {
        import("@/modules/webhooks/service/webhookService")
            .then(({ webhookService }) => webhookService.dispatch(campaign.teamId as string, "campaign.started", { campaignId, userId: effectiveUserId }))
            .catch(err => logger.error(`[Worker] Failed to dispatch campaign.started webhook`, { error: err.message }));
    }

    return {
        campaignId,
        leadsProcessed: leads.length,
        enrichmentJobsCreated: enrichmentJobs.length,
        jobIds: enrichmentJobs,
    };
}
