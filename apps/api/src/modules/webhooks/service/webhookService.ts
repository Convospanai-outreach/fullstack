import { prisma } from "@/lib/db";
import crypto from "crypto";
import { lookup } from "node:dns/promises";
import { JobQueue, NonRetryableJobError } from "@/lib/queue";
import { logger } from "@/lib/logger";
import { guardedRequest, isBlockedAddress } from "@/lib/safePublicFetch";

const WEBHOOK_TIMEOUT_MS = 10000;

// Outbound webhook URLs are user-supplied, so a delivery attempt must not be
// usable as a probe against internal infrastructure (SSRF). The blocked ranges are the
// shared list in safePublicFetch (it also covers IPv4-mapped IPv6, benchmarking and multicast ranges).

export async function assertSafeWebhookUrl(rawUrl: string) {
    let url: URL;
    try {
        url = new URL(rawUrl);
    } catch {
        throw new Error("Webhook URL is not a valid URL");
    }

    if (url.protocol !== "https:" && url.protocol !== "http:") {
        throw new Error(`Webhook URL protocol ${url.protocol} is not allowed`);
    }

    // A hostname can resolve to a private address, so check resolved IPs rather
    // than the literal hostname.
    const resolved = await lookup(url.hostname, { all: true });
    for (const { address } of resolved) {
        if (isBlockedAddress(address)) {
            throw new Error("Webhook URL resolves to a non-public address");
        }
    }
}

class WebhookService {
    private readonly WEBHOOK_SCHEMAS: Record<string, (data: any) => object> = {
        'lead.created': (d) => ({
            id: d.id,
            email: d.email,
            fullName: d.fullName,
            company: d.company,
            status: d.status,
            createdAt: d.createdAt
        }),
        'lead.enriched': (d) => ({
            id: d.id,
            email: d.email,
            company: d.company,
            jobTitle: d.jobTitle,
            location: d.location,
            enrichedAt: new Date().toISOString()
        }),
        'campaign.completed': (d) => ({
            id: d.id,
            name: d.name,
            totalLeads: d.leads,
            completedAt: new Date().toISOString()
        }),
        'JOB_DEAD_LETTERED': (d) => ({
            jobId: d.jobId,
            jobType: d.jobType,
            attempts: d.attempts,
            error: d.error
        })
    };

    private filterPayload(event: string, payload: any) {
        const schema = this.WEBHOOK_SCHEMAS[event];
        if (schema) {
            try {
                return schema(payload);
            } catch (e) {
                logger.warn(`[WebhookService] Schema serialization failed for ${event}, using raw payload`, { error: e });
            }
        }
        // For unknown events, we return the payload as-is for now (extensibility)
        return payload;
    }

    /**
     * Entry point to trigger webhooks for a team
     */
    async dispatch(teamId: string, event: string, payload: Record<string, any>) {
        try {
            const webhooks = await prisma.webhook.findMany({
                where: {
                    teamId,
                    isActive: true,
                    events: { has: event }
                }
            });

            for (const webhook of webhooks) {
                // Enqueue a job for each webhook to handle retries and async processing
                await JobQueue.enqueue("WEBHOOK_DISPATCH", {
                    webhookId: webhook.id,
                    event,
                    payload
                }, { teamId });
            }
        } catch (error) {
            logger.error(`[WebhookService] Dispatch failed for team ${teamId}`, { error, event });
        }
    }

    /**
     * Actual delivery logic (called by worker)
     */
    async processDelivery(webhookId: string, event: string, payload: Record<string, any>, teamId?: string) {
        // webhookId is caller-supplied and reachable directly via the
        // generic POST /api/jobs endpoint (OPEN-158) with no ownership
        // check of its own - when a teamId is available (the job's real,
        // server-set owner), verify the webhook actually belongs to it, or
        // a caller could fire another team's registered webhook with a
        // forged event/payload, HMAC-signed with that team's own secret.
        const webhook = teamId
            ? await prisma.webhook.findFirst({ where: { id: webhookId, teamId } })
            : await prisma.webhook.findUnique({ where: { id: webhookId } });

        if (!webhook || !webhook.isActive) return;

        const filteredPayload = this.filterPayload(event, payload);

        const body = JSON.stringify({
            event,
            timestamp: new Date().toISOString(),
            data: filteredPayload
        });

        const headers: Record<string, string> = {
            "Content-Type": "application/json",
            "X-CraftMyFunnel-Event": event,
        };

        // Add Signature if secret exists
        if (webhook.secret) {
            const signature = crypto
                .createHmac("sha256", webhook.secret)
                .update(body)
                .digest("hex");
            headers["X-CraftMyFunnel-Signature"] = signature;
        }

        const startTime = Date.now();
        let status = 0;
        let responseContent = null;
        let errorMessage = null;

        try {
            await assertSafeWebhookUrl(webhook.url);

            logger.info(`[WebhookService] Delivering webhook ${webhookId} to ${webhook.url}`, { event });
            // assertSafeWebhookUrl above gives a clear early error, but a fetch of its
            // own would resolve the host again, so a DNS answer that changed in between
            // (rebinding) could reach an internal address. guardedRequest checks the
            // address it actually connects to.
            // Redirects are never followed: Location could point anywhere (e.g. 302 ->
            // 169.254.169.254) (roadmap 3.5 / S-15).
            const response = await guardedRequest(webhook.url, {
                method: "POST",
                headers,
                body,
                signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
                maxBytes: 1000,
            });

            status = response.status;
            responseContent = response.body;

            if (status >= 300 && status < 400) {
                // Redirects are never followed, so a retry would only get the same
                // redirect: fail the job without retrying.
                throw new NonRetryableJobError(`Target returned redirect ${status}; redirects are not followed`);
            }
            if (status < 200 || status >= 300) {
                throw new Error(`Target returned ${status}`);
            }
            logger.info(`[WebhookService] Successfully delivered webhook ${webhookId}`, { status, duration: Date.now() - startTime });
        } catch (error) {
            errorMessage = error instanceof Error ? error.message : "Unknown error";
            logger.error(`[WebhookService] Delivery failed for webhook ${webhookId}`, { error: errorMessage, url: webhook.url });
            throw error; // Re-throw for JobQueue to handle retries
        } finally {
            const duration = Date.now() - startTime;

            // Log delivery attempt
            await prisma.webhookLog.create({
                data: {
                    webhookId,
                    event,
                    status,
                    payload,
                    ...(responseContent ? { response: { content: responseContent.substring(0, 1000) } } : {}),
                    error: errorMessage,
                    duration
                }
            });
        }
    }
}

export const webhookService = new WebhookService();
