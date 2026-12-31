
import { prisma } from "@/lib/db";
import { Job, Prisma } from "@prisma/client";
import { EXECUTION_MODES, RUNTIME_TARGETS } from "@/contracts/executionModes";
import { NotificationDispatcher } from "@/lib/notifications";

/**
 * The WorkerManager-owned queue uses lowercase status values. Uppercase values
 * such as `PENDING` are not part of this queue's claim contract.
 */
export const JOB_STATUS = {
    QUEUED: "queued",
    PENDING: "pending",
    RUNNING: "running",
    PROCESSING: "processing",
    SUCCEEDED: "succeeded",
    DEAD_LETTERED: "dead_lettered",
} as const;

const DEQUEUEABLE_JOB_STATUSES: string[] = [JOB_STATUS.QUEUED, JOB_STATUS.PENDING];
const RECOVERABLE_STALE_JOB_STATUSES: string[] = [JOB_STATUS.RUNNING, JOB_STATUS.PROCESSING];

export const STALE_JOB_RECOVERY_PAGE_SIZE = 100;

/**
 * Most jobs one team may have running while another team has work waiting. A campaign start
 * enqueues one job per lead, so without this cap one large campaign fills every worker slot and
 * every other team's sends, syncs and webhooks wait behind the whole batch.
 */
export const MAX_RUNNING_JOBS_PER_TEAM = 2;
export const STALE_JOB_RECOVERY_MAX_CONCURRENT_WRITES = 5;

/** A claim is immutable for the lifetime of one worker execution. */
export type JobClaim = Readonly<{
    jobId: string;
    version: number;
}>;

export type ClaimedJob = Job & { version: number };

export type JobType =
    | "campaign_execution"
    | "lead_enrichment"
    | "email_sending"
    | "linkedin_scraping"
    | "agent_run"
    | "agent_stop"
    | "data_export"
    | "LINKEDIN_ACTION"
    | "INBOX_SYNC"
    | "CRM_SYNC"
    | "WEBHOOK_DISPATCH"
    | "workflow_step"
    | "event_processing"
    | "CSV_IMPORT"
    | "SEQUENCE_ACTION"
    | "sequence_execution"
    | "INTEL_FOLLOWUP_REFRESH"
    | "lead_scoring"
    | "lead_rescore"
    | "landing_lead_intake"
    | "meta_capi_lead"
    | "order_captured"
    | "warmup_seed_reply"
    | "EMAIL_DRAFT_BATCH_SUBMIT"
    | "EMAIL_DRAFT_BATCH_POLL"
    | "invoice_pdf_render"
    | "playbook_generate"
    | "reply_classification"
    | "inbox_placement_check"
    | "scheduled_inbox_reply"
    | "mailbox_reputation_check"
    | "reply_subsequence_inbound"
    | "reply_subsequence_notice"
    | "whatsapp_reply_classification"
    | "whatsapp_send";

export interface JobPayload {
    leadId?: string | undefined;
    url?: string | undefined;
    action?: string | undefined;
    templateId?: string | undefined;
    teamId?: string | undefined;
    userId?: string | undefined;
    text?: string | undefined;
    // Catch-all for dynamic payload data
    [key: string]: any;
}

export class JobClaimLostError extends Error {
    constructor(jobId: string) {
        super(`Job claim ownership was lost for job ${jobId}.`);
        this.name = "JobClaimLostError";
    }
}

/** A handler failure that retrying can't fix: the job is dead-lettered on its first failure. */
export class NonRetryableJobError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "NonRetryableJobError";
    }
}

type JobOptions = {
    priority?: number;
    processAt?: Date | null;
    teamId?: string | null;
    idempotencyKey?: string;
    version?: number;
    executionMode?: (typeof EXECUTION_MODES)[number];
    targetRuntime?: (typeof RUNTIME_TARGETS)[number];
    taskId?: string;
    expiresAt?: Date | null;
    policy?: Record<string, any> | null;
    auditContext?: Record<string, any> | null;
    correlationId?: string | null;
};

export class JobQueue {
    /** The row a new job is written as. */
    private static async jobData(type: JobType, payload: JobPayload, options: JobOptions) {
        // Jobs that only carry the team in their payload still count against that team's running cap.
        const teamId = options.teamId ?? (typeof payload.teamId === "string" && payload.teamId ? payload.teamId : null);

        const data: any = {
            type,
            payload: { ...payload }, // Clone to avoid mutation
            priority: options.priority ?? 0,
            processAt: options.processAt ?? new Date(),
            teamId,
            tenantId: teamId,
            status: JOB_STATUS.QUEUED,
            version: options.version ?? 1,
            taskType: type,
            executionMode: options.executionMode ?? "saas_only",
            targetRuntime: options.targetRuntime ?? "saas_only",
            taskId: options.taskId ?? `task_${crypto.randomUUID()}`,
            expiresAt: options.expiresAt ?? null,
            policy: options.policy ?? null,
            auditContext: options.auditContext ?? null,
            correlationId: options.correlationId ?? null
        };

        // [Observability] Propagate correlationId to worker
        if (!data.payload.correlationId) {
            try {
                const { RequestContext } = await import("@/lib/requestContext");
                const cid = RequestContext.getCorrelationId();
                if (cid) {
                    data.payload.correlationId = cid;
                }
            } catch (e) { /* ignore */ }
        }

        if (options.idempotencyKey) {
            data.idempotencyKey = options.idempotencyKey;
        }
        return data;
    }

    /**
     * Enqueue many jobs of one type with one write. A key that already has a job is skipped, so only the
     * jobs created now are returned.
     */
    static async enqueueMany(
        type: JobType,
        jobs: { payload: JobPayload; idempotencyKey: string }[],
        options: { priority?: number; teamId?: string | null } = {}
    ): Promise<{ id: string }[]> {
        if (jobs.length === 0) return [];
        const data = await Promise.all(jobs.map((job) => this.jobData(type, job.payload, { ...options, idempotencyKey: job.idempotencyKey })));
        return prisma.job.createManyAndReturn({ data, skipDuplicates: true, select: { id: true } });
    }

    /**
     * Enqueue a new job
     */
    static async enqueue(
        type: JobType,
        payload: JobPayload,
        options: {
            priority?: number;
            processAt?: Date | null;
            teamId?: string | null;
            idempotencyKey?: string;
            requireIdempotency?: boolean;
            version?: number;
            executionMode?: (typeof EXECUTION_MODES)[number];
            targetRuntime?: (typeof RUNTIME_TARGETS)[number];
            taskId?: string;
            expiresAt?: Date | null;
            policy?: Record<string, any> | null;
            auditContext?: Record<string, any> | null;
            correlationId?: string | null;
            client?: Pick<Parameters<Parameters<typeof prisma.$transaction>[0]>[0], "job">;
        } = {}
    ): Promise<Job> {
        // Transaction callers lock the logical job key before enqueue. PostgreSQL cannot
        // recover from a rejected write by refetching inside that same transaction.
        const client = options.client ?? prisma;
        if (options.requireIdempotency && !options.idempotencyKey) {
            throw new Error("Idempotency key required for this job type");
        }

        // If idempotencyKey is provided, check for existing job
        if (options.idempotencyKey) {
            const existingJob = await client.job.findUnique({
                where: { idempotencyKey: options.idempotencyKey }
            });
            if (existingJob) return existingJob;
        }

        const data = await this.jobData(type, payload, options);

        try {
            return await client.job.create({ data });
        } catch (error: any) {
            if (error?.code === "P2002" && options.idempotencyKey && !options.client) {
                const target = error.meta?.target;
                const targetFields = Array.isArray(target)
                    ? target.filter((value): value is string => typeof value === "string")
                    : typeof target === "string"
                        ? [target]
                        : [];
                const isIdempotencyConflict = targetFields.some((value) => {
                    const normalized = value.toLowerCase().replace(/[^a-z0-9]/g, "");
                    return normalized.includes("idempotencykey");
                });
                if (isIdempotencyConflict) {
                    const existingJob = await client.job.findUnique({
                        where: { idempotencyKey: options.idempotencyKey }
                    });
                    if (existingJob) return existingJob;
                }
            }
            throw error;
        }
    }

    /**
     * Dequeue the next available job
     * Uses a transaction to lock the job row
     */
    static async dequeue(): Promise<ClaimedJob | null> {
        const now = new Date();
        const eligible = {
            status: { in: DEQUEUEABLE_JOB_STATUSES },
            processAt: { lte: now },
        };
        const findCandidates = (where: Prisma.JobWhereInput) => prisma.job.findMany({
            where,
            orderBy: [
                { priority: "desc" },
                { processAt: "asc" },
            ],
            take: 5,
        });

        // Teams already at their running cap wait while other teams have eligible jobs.
        const running = await prisma.job.groupBy({
            by: ["teamId"],
            where: { status: JOB_STATUS.RUNNING, teamId: { not: null } },
            _count: { _all: true },
        });
        const cappedTeamIds = running
            .filter((group) => group._count._all >= MAX_RUNNING_JOBS_PER_TEAM)
            .map((group) => group.teamId as string);

        let candidates = cappedTeamIds.length > 0
            ? await findCandidates({ ...eligible, OR: [{ teamId: null }, { teamId: { notIn: cappedTeamIds } }] })
            : await findCandidates(eligible);
        // Nobody else is waiting: let the capped teams use the free slots rather than leave them idle.
        if (candidates.length === 0 && cappedTeamIds.length > 0) {
            candidates = await findCandidates(eligible);
        }

        for (const candidate of candidates) {
            try {
                // Claim atomically: only return the job if the row is still eligible.
                const nextClaimVersion = (candidate.version ?? 0) + 1;
                const claim = await prisma.job.updateMany({
                    where: {
                        id: candidate.id,
                        status: { in: DEQUEUEABLE_JOB_STATUSES },
                        processAt: { lte: now },
                        version: candidate.version,
                    },
                    data: {
                        status: JOB_STATUS.RUNNING,
                        startedAt: new Date(),
                        attempts: { increment: 1 },
                        version: nextClaimVersion,
                    }
                });

                if (claim.count === 0) {
                    continue;
                }

                const claimedJob = await prisma.job.findFirst({
                    where: { id: candidate.id, status: JOB_STATUS.RUNNING, version: nextClaimVersion }
                });

                if (claimedJob && claimedJob.version === nextClaimVersion) {
                    return { ...claimedJob, version: nextClaimVersion };
                }
            } catch (err) {
                // Concurrency: someone else grabbed it, try next
                continue;
            }
        }

        return null;
    }

    /**
     * Mark job as completed
     */
    static async complete(jobId: string, claimVersion: number, result?: any) {
        const completed = await prisma.job.updateMany({
            where: { id: jobId, status: JOB_STATUS.RUNNING, version: claimVersion },
            data: {
                status: JOB_STATUS.SUCCEEDED,
                completedAt: new Date(),
                result: result || {},
            },
        });

        if (completed.count !== 1) {
            throw new JobClaimLostError(jobId);
        }

        return prisma.job.findUnique({ where: { id: jobId } });
    }

    static async assertClaim(jobId: string, claimVersion: number) {
        const owned = await prisma.job.updateMany({
            where: { id: jobId, status: JOB_STATUS.RUNNING, version: claimVersion },
            data: { version: claimVersion },
        });

        if (owned.count !== 1) {
            throw new JobClaimLostError(jobId);
        }
    }

    /**
     * Notes on the job that its email is about to go out. An attempt that finds the note must not send: the earlier
     * one ended without saying whether the email left. Throws when this worker no longer owns the job.
     * The note is in the payload, so a deferral that stores a new payload (nothing was sent) removes it. It is merged in
     * SQL because deleting the lead takes text out of the payload meanwhile.
     */
    static async markSendStarted(claim: JobClaim) {
        const marked = await prisma.$executeRaw`
            UPDATE "Job" SET "payload" = "payload" || jsonb_build_object('sendStartedAt', ${new Date().toISOString()}::text)
            WHERE "id" = ${claim.jobId} AND "status" = ${JOB_STATUS.RUNNING} AND "version" = ${claim.version}`;
        if (marked !== 1) throw new JobClaimLostError(claim.jobId);
    }

    /**
     * Requeue a currently running job without consuming its claim attempt.
     */
    static async defer(
        jobId: string,
        claimVersion: number,
        options: { processAt: Date; reason: "MAILBOX_LEASE_CONTENDED" | "MAILBOX_REPUTATION_HOLD" | "TEAM_SENDING_HOLD" | "GROWTH_CAP" | "REPLY_SUBSEQUENCE_HELD" | "POSTAL_ADDRESS_NOT_SET" | "SEND_WAIT" | "LEAD_CHECK"; payload?: JobPayload }
    ) {
        const deferred = await prisma.job.updateMany({
            where: {
                id: jobId,
                status: JOB_STATUS.RUNNING,
                version: claimVersion,
                attempts: { gt: 0 },
            },
            data: {
                status: JOB_STATUS.QUEUED,
                processAt: options.processAt,
                startedAt: null,
                error: options.reason,
                attempts: { decrement: 1 },
                ...(options.payload ? { payload: options.payload as any } : {}),
            },
        });
        if (deferred.count !== 1) {
            throw new JobClaimLostError(jobId);
        }
        return prisma.job.findUnique({ where: { id: jobId } });
    }

    /**
     * Mark job as failed. Retry if attempts < maxAttempts, unless the failure is
     * not retryable.
     */
    static async fail(jobId: string, claimVersion: number, error: string, retryable = true) {
        const job = await prisma.job.findFirst({
            where: { id: jobId, status: JOB_STATUS.RUNNING, version: claimVersion },
        });
        if (!job) throw new JobClaimLostError(jobId);

        const isRetryable = retryable && job.attempts < job.maxAttempts;

        if (isRetryable) {
            // Schedule retry with exponential backoff
            const backoffSeconds = Math.pow(2, job.attempts) * 30; // 30s, 60s, 120s...
            const nextProcessAt = new Date(Date.now() + backoffSeconds * 1000);

            const retried = await prisma.job.updateMany({
                where: { id: jobId, status: JOB_STATUS.RUNNING, version: claimVersion },
                data: {
                    status: JOB_STATUS.QUEUED, // Reset to queued for retry
                    error: error,
                    processAt: nextProcessAt,
                },
            });
            if (retried.count !== 1) throw new JobClaimLostError(jobId);
            return prisma.job.findUnique({ where: { id: jobId } });
        } else {
            // Permanent failure -> Dead Letter
            const deadLettered = await prisma.job.updateMany({
                where: { id: jobId, status: JOB_STATUS.RUNNING, version: claimVersion },
                data: {
                    status: JOB_STATUS.DEAD_LETTERED,
                    completedAt: new Date(),
                    error: error,
                },
            });
            if (deadLettered.count !== 1) throw new JobClaimLostError(jobId);

            const updatedJob = await prisma.job.findUnique({ where: { id: jobId } });
            
            const payload = job.payload as any;
            if (payload && payload.userId) {
                await NotificationDispatcher.send(
                    payload.userId,
                    "SYSTEM",
                    "Job Failed",
                    `Job ${job.type} permanently failed after ${job.attempts} attempts`,
                    { jobId: job.id, error }
                );
            }
            
            return updatedJob;
        }
    }

    /**
     * Touched periodically by long-running handlers (e.g. CRM_SYNC's per-lead
     * loop) so resetStaleJobs below doesn't reclaim a job that is still
     * actively running just because it has been executing longer than the
     * stale threshold. Matched on version so a claim that was already
     * reclaimed/completed/failed silently no-ops instead of resurrecting it.
     */
    static async heartbeat(jobId: string, claimVersion: number) {
        await prisma.job.updateMany({
            where: { id: jobId, status: JOB_STATUS.RUNNING, version: claimVersion },
            data: { heartbeatAt: new Date() },
        });
    }

    /**
     * Requeues stale WorkerManager claims and invalidates their generation.
     * This protects against worker crashes.
     */
    static async resetStaleJobs(maxAgeMs: number = 1000 * 60 * 15) {
        const threshold = new Date(Date.now() - maxAgeMs);
        // A job with a recent heartbeat is still actively running regardless
        // of how long ago it started - only fall back to startedAt for jobs
        // whose handler never calls heartbeat().
        const isStale = {
            OR: [
                { heartbeatAt: { lte: threshold } },
                { heartbeatAt: null, startedAt: { lte: threshold } },
            ],
        };
        let afterId: string | undefined;
        let resetCount = 0;

        for (;;) {
            const staleJobs = await prisma.job.findMany({
                where: {
                    status: { in: RECOVERABLE_STALE_JOB_STATUSES },
                    ...isStale,
                    ...(afterId ? { id: { gt: afterId } } : {}),
                },
                select: { id: true, status: true, version: true },
                orderBy: { id: "asc" },
                take: STALE_JOB_RECOVERY_PAGE_SIZE,
            });

            if (staleJobs.length === 0) break;

            let nextJobIndex = 0;
            const resetPage = async () => {
                let localResetCount = 0;
                while (nextJobIndex < staleJobs.length) {
                    const job = staleJobs[nextJobIndex++];
                    const result = await prisma.job.updateMany({
                        where: {
                            id: job.id,
                            status: job.status,
                            version: job.version,
                            ...isStale,
                        },
                        data: {
                            status: JOB_STATUS.QUEUED,
                            startedAt: null,
                            completedAt: null,
                            error: "Stale job reset by watchdog.",
                            version: (job.version ?? 0) + 1,
                        },
                    });
                    localResetCount += result.count;
                }
                return localResetCount;
            };

            const workers = Array.from(
                { length: Math.min(STALE_JOB_RECOVERY_MAX_CONCURRENT_WRITES, staleJobs.length) },
                () => resetPage(),
            );
            const pageResults = await Promise.all(workers);
            resetCount += pageResults.reduce((count, pageCount) => count + pageCount, 0);

            afterId = staleJobs[staleJobs.length - 1].id;
            if (staleJobs.length < STALE_JOB_RECOVERY_PAGE_SIZE) break;
        }

        if (resetCount > 0) {
            console.log(`[JobQueue] Reset ${resetCount} stale jobs to queued.`);
        }
        return resetCount;
    }
}
