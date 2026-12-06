import { prisma } from "@/lib/db";
import { linkedinRunnerService } from "@/modules/linkedin-runner/service/linkedinRunnerService";
import { logger, logWorker } from "@/lib/logger";
import { isBlockedOnChannel } from "@/lib/leadOptOut";

/**
 * LinkedIn Automation Worker
 * Handles background processing of LinkedIn actions
 */
export async function handleLinkedInScrape(payload: {
    profileUrl: string;
    action?: string;
    leadId?: string;
    teamId?: string;
}) {
    const { profileUrl, action = "scrape", leadId, teamId } = payload;

    logWorker(leadId || profileUrl, `LINKEDIN_${action.toUpperCase()}`, { profileUrl, teamId });

    try {
        // The job may have waited in the queue since the route checked, and the person may have opted out since.
        // Only a profile read is allowed to a lead who must not be contacted. Without a teamId the lead can't be
        // looked up safely, so this check (like the status write below) needs one.
        if (leadId && teamId && action !== "scrape") {
            const lead = await prisma.lead.findFirst({ where: { id: leadId, teamId }, select: { status: true } });
            if (lead && isBlockedOnChannel(lead.status, "SOCIAL")) {
                logger.info(`[Worker] LinkedIn ${action} skipped: lead is marked do not contact`, { leadId, teamId });
                return { skipped: true, reason: "do_not_contact" };
            }
        }

        const result = await linkedinRunnerService.runAutomation({
            profileUrl,
            action,
        });

        // Log activity
        await prisma.activity.create({
            data: {
                type: `linkedin_${action}`,
                meta: {
                    profileUrl,
                    leadId,
                    result: result.result,
                },
            },
        });

        // Update lead if applicable. Scoped by teamId too, not just the
        // route-level pre-check - same defense-in-depth anti-pattern already
        // fixed under OPEN-99/109/110/118/120/121/122/123. When teamId isn't
        // present (an older/direct enqueue with no caller context), skip the
        // write rather than updating an unscoped lead.
        if (leadId && action === "connect" && teamId) {
            // Only a lead nobody has worked yet: this must not overwrite a reply, a meeting or an opt-out.
            await prisma.lead.updateMany({
                where: { id: leadId, teamId, status: { equals: "NEW", mode: "insensitive" } },
                data: { status: "connection_sent" },
            });
        }

        logger.info(`[Worker] LinkedIn ${action} successful for ${profileUrl}`, { leadId, teamId });

        return result;
    } catch (error) {
        const errorMessage = error instanceof Error ? error.message : "Unknown error";
        logger.error(`[Worker] LinkedIn automation failed for ${profileUrl}`, { action, error: errorMessage });
        throw error;
    }
}
