import { beforeEach, describe, expect, it, Mock, vi } from "vitest";
import { JobQueue } from "@/lib/queue";
import { SequenceService } from "@/modules/email-campaigner/service/sequenceService";
import { worker } from "../job-processor";
import { runRetentionSweep } from "../handlers/retentionSweep";
import { refreshInrPlanPrices } from "@/modules/billing/service/inrPricing";
import { recordHeartbeat } from "@/lib/serviceHeartbeat";
import { WorkerManager } from "../worker-manager";

vi.mock("@/lib/queue", () => ({
    JobClaimLostError: class JobClaimLostError extends Error {},
    JobQueue: {
        dequeue: vi.fn(),
        resetStaleJobs: vi.fn().mockResolvedValue(0),
    },
}));

vi.mock("@/modules/scheduler/schedulerService", () => ({
    schedulerService: { processDueSchedules: vi.fn().mockResolvedValue(undefined) },
}));

vi.mock("@/modules/email-campaigner/service/sequenceService", () => ({
    SequenceService: { processDue: vi.fn().mockResolvedValue([]) },
}));

vi.mock("@/modules/email-campaigner/service/googleMailboxService", () => ({
    renewDueGoogleMailboxWatches: vi.fn().mockResolvedValue([]),
    syncDueGoogleMailboxes: vi.fn().mockResolvedValue([]),
    advanceMailboxWarmup: vi.fn().mockResolvedValue({ count: 0 }),
}));

vi.mock("@/modules/email-campaigner/service/imapMailboxService", () => ({
    syncDueImapMailboxes: vi.fn().mockResolvedValue([]),
}));

vi.mock("@/modules/email-campaigner/service/warmupSeedService", () => ({
    sendWarmupSeedTraffic: vi.fn().mockResolvedValue({ sent: 0 }),
}));

vi.mock("@/modules/creator-funnel/keywordTriggers", () => ({
    sendPendingAutoReplies: vi.fn().mockResolvedValue({ handled: 0 }),
}));

vi.mock("@/services/extensionLeadCaptureService", () => ({
    enrollWaitingSequences: vi.fn().mockResolvedValue(0),
}));

vi.mock("@/modules/creator-funnel/checkoutHooks", () => ({
    processAbandonedCarts: vi.fn().mockResolvedValue({ enrolled: 0 }),
}));

vi.mock("@/modules/creator-funnel/contentPublisher", () => ({
    publishDuePosts: vi.fn().mockResolvedValue({ published: 0, failed: 0 }),
}));

vi.mock("../job-processor", () => ({
    worker: { performJob: vi.fn().mockResolvedValue(undefined) },
}));

vi.mock("@/lib/outboxService", () => ({
    OutboxService: { relayPendingEvents: vi.fn().mockResolvedValue(0) },
}));

vi.mock("@/modules/governance/ApprovalService", () => ({
    ApprovalService: {
        autoDenyExpiredApprovals: vi.fn().mockResolvedValue(0),
        warnExpiringApprovals: vi.fn().mockResolvedValue(0),
    },
}));

vi.mock("@/modules/governance/approvalNudges", () => ({
    sendApprovalNudges: vi.fn().mockResolvedValue({ teams: 0, emails: 0, failed: 0 }),
}));

vi.mock("../handlers/overseerHandler", () => ({
    processOverseerTick: vi.fn().mockResolvedValue({ candidates: 0, nudgesCreated: 0 }),
}));

vi.mock("@/modules/overseer/breakerService", () => ({
    evaluateBreakers: vi.fn().mockResolvedValue({ teamsEvaluated: 0, tripped: 0 }),
}));

vi.mock("@/modules/overseer/overseerSignalService", () => ({
    detectProviderDegradation: vi.fn().mockResolvedValue({ providersChecked: 0, signalsOpened: 0, signalsResolved: 0 }),
}));

vi.mock("../handlers/facebook-leads-worker", () => ({
    syncDueFacebookLeadSources: vi.fn().mockResolvedValue([]),
}));

vi.mock("@/modules/branding/customDomainPoller", () => ({
    pollPendingCustomDomains: vi.fn().mockResolvedValue([]),
}));

vi.mock("../handlers/shadowSignalReconciliationWorker", () => ({
    reconcileOrphanedShadowSignals: vi.fn().mockResolvedValue({ scanned: 0, matched: 0 }),
}));

vi.mock("@/modules/billing/service/inrPricing", () => ({
    refreshInrPlanPrices: vi.fn().mockResolvedValue({ rate: 94.47, prices: {} }),
}));

vi.mock("../handlers/retentionSweep", () => ({
    runRetentionSweep: vi.fn().mockResolvedValue([]),
}));

vi.mock("@/modules/lead-check/leadCheckService", () => ({
    runLeadChecks: vi.fn().mockResolvedValue({ checked: 0, waiting: 0 }),
}));

vi.mock("@/modules/lead-stage/leadStageRules", () => ({
    runStageRules: vi.fn().mockResolvedValue({ scored: 0 }),
}));

vi.mock("@/modules/inbox/dailyDigestService", () => ({
    runDailyDigest: vi.fn().mockResolvedValue({ considered: 0, sent: 0, skippedEmpty: 0, failed: 0 }),
}));

vi.mock("@/modules/growth/weeklyPulseService", () => ({
    runWeeklyPulse: vi.fn().mockResolvedValue({ sent: 0, alreadySent: 0, skippedTeams: 0, failed: 0 }),
}));

vi.mock("@/lib/serviceHeartbeat", () => ({
    recordHeartbeat: vi.fn().mockResolvedValue(undefined),
    processStats: () => ({ uptimeSec: 1, rssMb: 100, heapUsedMb: 50 }),
}));

describe("WorkerManager claim propagation", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("passes the exact concrete dequeue version to executeJob", async () => {
        const manager = new WorkerManager();
        const executeJob = vi.spyOn(manager as any, "executeJob").mockImplementation(async () => {
            await manager.stop();
        });
        vi.spyOn(manager as any, "handleMaintenanceTick").mockResolvedValue(undefined);
        (JobQueue.dequeue as Mock).mockResolvedValueOnce({ id: "job-1", version: 7 });

        await manager.start();

        expect(executeJob).toHaveBeenCalledWith({ jobId: "job-1", version: 7 });
    });

    it("passes the same immutable claim to worker.performJob", async () => {
        const manager = new WorkerManager();
        const claim = { jobId: "job-1", version: 7 };

        await (manager as any).executeJob(claim);

        expect(worker.performJob).toHaveBeenCalledWith(claim);
    });

    it("tracks concurrent versions of one job independently and drains both claim generations", async () => {
        const manager = new WorkerManager();
        let resolveOld!: () => void;
        let resolveNew!: () => void;
        const oldExecution = new Promise<void>((resolve) => { resolveOld = resolve; });
        const newExecution = new Promise<void>((resolve) => { resolveNew = resolve; });
        (worker.performJob as Mock)
            .mockImplementationOnce(() => oldExecution)
            .mockImplementationOnce(() => newExecution);

        const oldClaim = (manager as any).executeJob({ jobId: "job-1", version: 1 });
        const newClaim = (manager as any).executeJob({ jobId: "job-1", version: 2 });
        expect((manager as any).activeJobs.size).toBe(2);

        let stopped = false;
        const stopping = manager.stop().then(() => { stopped = true; });
        await Promise.resolve();
        expect(stopped).toBe(false);

        resolveOld();
        await oldClaim;
        expect((manager as any).activeJobs.size).toBe(1);
        expect(stopped).toBe(false);

        resolveNew();
        await newClaim;
        await stopping;
        expect((manager as any).activeJobs.size).toBe(0);
    });

    it("tracks distinct job IDs normally", async () => {
        const manager = new WorkerManager();
        let resolveFirst!: () => void;
        let resolveSecond!: () => void;
        (worker.performJob as Mock)
            .mockImplementationOnce(() => new Promise<void>((resolve) => { resolveFirst = resolve; }))
            .mockImplementationOnce(() => new Promise<void>((resolve) => { resolveSecond = resolve; }));

        const first = (manager as any).executeJob({ jobId: "job-1", version: 1 });
        const second = (manager as any).executeJob({ jobId: "job-2", version: 1 });
        expect((manager as any).activeJobs.size).toBe(2);

        resolveFirst();
        resolveSecond();
        await Promise.all([first, second]);
        expect((manager as any).activeJobs.size).toBe(0);
    });
});

describe("WorkerManager maintenance tick", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("processes due sequence steps on the maintenance tick", async () => {
        const manager = new WorkerManager();

        await (manager as any).handleMaintenanceTick();

        expect(SequenceService.processDue).toHaveBeenCalledWith({});
    });

    it("records a worker heartbeat once a minute", async () => {
        const manager = new WorkerManager();

        await (manager as any).handleMaintenanceTick();
        await (manager as any).handleMaintenanceTick();

        expect(recordHeartbeat).toHaveBeenCalledTimes(1);
        expect(recordHeartbeat).toHaveBeenCalledWith("worker", expect.any(Date), { uptimeSec: 1, rssMb: 100, heapUsedMb: 50, activeJobs: 0, emailKeySet: expect.any(Number), emailSent: 0, emailFailed: 0, lastEmailErrorStatus: 0 });
    });

    it("reports whether the worker can send email, without the key", async () => {
        for (const [key, expected] of [["re_secret", 1], ["", 0]] as const) {
            vi.stubEnv("RESEND_API_KEY", key);
            vi.mocked(recordHeartbeat).mockClear();
            await (new WorkerManager() as any).handleMaintenanceTick();
            const meta = vi.mocked(recordHeartbeat).mock.calls[0]![2];
            expect(meta.emailKeySet).toBe(expected);
            expect(JSON.stringify(meta)).not.toContain("re_secret");
        }
        vi.unstubAllEnvs();
    });

    it("re-prices plans in INR on the first pass and then daily, not on every pass", async () => {
        const manager = new WorkerManager();

        await (manager as any).handleMaintenanceTick();
        await (manager as any).handleMaintenanceTick();

        expect(refreshInrPlanPrices).toHaveBeenCalledTimes(1);
    });

    it("does not re-run sequence processing before its interval elapses", async () => {
        const manager = new WorkerManager();

        await (manager as any).handleMaintenanceTick();
        await (manager as any).handleMaintenanceTick();

        expect(SequenceService.processDue).toHaveBeenCalledTimes(1);
    });

    it("publishes due content posts once a minute, and a publisher failure doesn't stop the tick", async () => {
        const { publishDuePosts } = await import("@/modules/creator-funnel/contentPublisher");
        (publishDuePosts as Mock).mockRejectedValueOnce(new Error("meta down"));
        const manager = new WorkerManager();

        await (manager as any).handleMaintenanceTick();
        await (manager as any).handleMaintenanceTick();

        expect(publishDuePosts).toHaveBeenCalledTimes(1);
        expect(runRetentionSweep).toHaveBeenCalled();
    });

    it("a failing maintenance sweep neither stops the sweeps after it nor retries on the next pass", async () => {
        const { syncDueGoogleMailboxes } = await import("@/modules/email-campaigner/service/googleMailboxService");
        const { OutboxService } = await import("@/lib/outboxService");
        (syncDueGoogleMailboxes as Mock).mockRejectedValueOnce(new Error("google down"));
        const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
        const manager = new WorkerManager();

        await expect((manager as any).handleMaintenanceTick()).resolves.toBeUndefined();
        await (manager as any).handleMaintenanceTick();

        expect(OutboxService.relayPendingEvents).toHaveBeenCalledTimes(1);
        expect(runRetentionSweep).toHaveBeenCalledTimes(1);
        expect(syncDueGoogleMailboxes).toHaveBeenCalledTimes(1);
        expect(errorLog).toHaveBeenCalledWith(expect.stringContaining("MailboxSync sweep failed"));
        errorLog.mockRestore();
    });

    it("runs approval reminders after auto-deny, and a failing reminder does not stop auto-deny", async () => {
        const { sendApprovalNudges } = await import("@/modules/governance/approvalNudges");
        const { ApprovalService } = await import("@/modules/governance/ApprovalService");
        (sendApprovalNudges as Mock).mockRejectedValueOnce(new Error("down"));
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        await (new WorkerManager() as any).handleMaintenanceTick();
        expect(sendApprovalNudges).toHaveBeenCalledTimes(1);
        expect(ApprovalService.autoDenyExpiredApprovals).toHaveBeenCalledTimes(1);

        // And the other way round: a failing auto-deny does not stop the reminders.
        vi.clearAllMocks();
        (ApprovalService.autoDenyExpiredApprovals as Mock).mockRejectedValueOnce(new Error("down"));
        await (new WorkerManager() as any).handleMaintenanceTick();
        expect(sendApprovalNudges).toHaveBeenCalledTimes(1);
    });

    it("keeps dequeuing jobs when the scheduler sweep throws", async () => {
        const { schedulerService } = await import("@/modules/scheduler/schedulerService");
        (schedulerService.processDueSchedules as Mock).mockRejectedValueOnce(new Error("db down"));
        vi.spyOn(console, "error").mockImplementation(() => {});
        (JobQueue.dequeue as Mock).mockResolvedValueOnce(null);
        const manager = new WorkerManager();
        (manager as any).idleDelay = 10;

        const loop = manager.start();
        await vi.waitFor(() => expect(JobQueue.dequeue).toHaveBeenCalled());
        await manager.stop();
        await loop;
    });

    it("does not run the seed warmup exchange unless WARMUP_SEED_EXCHANGE is on", async () => {
        const { sendWarmupSeedTraffic } = await import("@/modules/email-campaigner/service/warmupSeedService");
        const previous = process.env["WARMUP_SEED_EXCHANGE"];
        try {
            delete process.env["WARMUP_SEED_EXCHANGE"];
            await (new WorkerManager() as any).handleMaintenanceTick();
            expect(sendWarmupSeedTraffic).not.toHaveBeenCalled();

            process.env["WARMUP_SEED_EXCHANGE"] = "on";
            await (new WorkerManager() as any).handleMaintenanceTick();
            expect(sendWarmupSeedTraffic).toHaveBeenCalledTimes(1);
        } finally {
            if (previous === undefined) delete process.env["WARMUP_SEED_EXCHANGE"];
            else process.env["WARMUP_SEED_EXCHANGE"] = previous;
        }
    });

    it("runs the retention sweep on the maintenance tick, at most once per day", async () => {
        const manager = new WorkerManager();

        await (manager as any).handleMaintenanceTick();
        await (manager as any).handleMaintenanceTick();

        expect(runRetentionSweep).toHaveBeenCalledTimes(1);
        expect((manager as any).retentionInterval).toBe(24 * 60 * 60 * 1000);
    });

    it("checks leads every 5 minutes, and a failing check stops nothing", async () => {
        const { runLeadChecks } = await import("@/modules/lead-check/leadCheckService");
        (runLeadChecks as Mock).mockRejectedValueOnce(new Error("db down"));
        const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
        const manager = new WorkerManager();

        await expect((manager as any).handleMaintenanceTick()).resolves.toBeUndefined();
        await (manager as any).handleMaintenanceTick();

        expect(runLeadChecks).toHaveBeenCalledTimes(1);
        expect((manager as any).leadCheckInterval).toBe(5 * 60 * 1000);
        errorLog.mockRestore();
    });

    it("does not hold up the job loop while leads are checked, and never runs two checks at once", async () => {
        const { runLeadChecks } = await import("@/modules/lead-check/leadCheckService");
        let finish = () => {};
        (runLeadChecks as Mock).mockReturnValueOnce(new Promise((resolve) => { finish = () => resolve({ checked: 0, waiting: 0 }); }));
        const manager = new WorkerManager() as any;

        await manager.handleMaintenanceTick();
        await vi.waitFor(() => expect(runLeadChecks).toHaveBeenCalledTimes(1));
        manager.lastLeadCheckTick = 0; // due again while the first one still waits for Jev
        await manager.handleMaintenanceTick();
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(runLeadChecks).toHaveBeenCalledTimes(1);

        finish();
        await new Promise((resolve) => setTimeout(resolve, 0));
        manager.lastLeadCheckTick = 0;
        await manager.handleMaintenanceTick();
        await vi.waitFor(() => expect(runLeadChecks).toHaveBeenCalledTimes(2));
    });

    it("asks for the daily and the weekly email once per UTC clock hour, and neither failing stops the other", async () => {
        const { runDailyDigest } = await import("@/modules/inbox/dailyDigestService");
        const { runWeeklyPulse } = await import("@/modules/growth/weeklyPulseService");
        const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
        const clock = vi.spyOn(Date, "now");
        const manager = new WorkerManager() as any;
        const tickAt = async (time: string) => {
            clock.mockReturnValue(Date.parse(time));
            await manager.handleMaintenanceTick();
        };

        (runDailyDigest as Mock).mockRejectedValueOnce(new Error("db down"));
        // A UTC hour begins at half past in India: this one is 9:30 to 10:29 there.
        await tickAt("2026-12-21T04:05:00Z");
        await tickAt("2026-12-21T04:55:00Z");
        await vi.waitFor(() => expect(runWeeklyPulse).toHaveBeenCalledTimes(1));
        expect(runWeeklyPulse).toHaveBeenCalledWith(new Date("2026-12-21T04:05:00Z"));

        (runWeeklyPulse as Mock).mockRejectedValueOnce(new Error("db down"));
        await tickAt("2026-12-21T05:00:00Z");
        await vi.waitFor(() => expect(runWeeklyPulse).toHaveBeenCalledTimes(2));
        await vi.waitFor(() => expect(manager.weeklyPulseRunning).toBe(false));
        await tickAt("2026-12-21T06:00:00Z");
        await vi.waitFor(() => expect(runWeeklyPulse).toHaveBeenCalledTimes(3));
        expect(runDailyDigest).toHaveBeenCalledTimes(3);
        clock.mockRestore();
        errorLog.mockRestore();
    });

    it("does not hold up the job loop while the weekly emails go out, and never sends two batches at once", async () => {
        const { runWeeklyPulse } = await import("@/modules/growth/weeklyPulseService");
        let finish = () => {};
        (runWeeklyPulse as Mock).mockReturnValueOnce(new Promise((resolve) => { finish = () => resolve({ sent: 0, alreadySent: 0, skippedTeams: 0, failed: 0 }); }));
        const clock = vi.spyOn(Date, "now");
        const manager = new WorkerManager() as any;
        const tickAt = async (time: string) => {
            clock.mockReturnValue(Date.parse(time));
            await manager.handleMaintenanceTick();
        };

        await tickAt("2026-12-21T04:05:00Z"); // comes back although the emails are not out yet
        await vi.waitFor(() => expect(runWeeklyPulse).toHaveBeenCalledTimes(1));
        await tickAt("2026-12-21T05:05:00Z");
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(runWeeklyPulse).toHaveBeenCalledTimes(1);

        finish();
        await vi.waitFor(() => expect(manager.weeklyPulseRunning).toBe(false));
        await tickAt("2026-12-21T06:05:00Z");
        await vi.waitFor(() => expect(runWeeklyPulse).toHaveBeenCalledTimes(2));
        clock.mockRestore();
    });

    it("applies the stage rules every 5 minutes, and a failing pass stops nothing", async () => {
        const { runStageRules } = await import("@/modules/lead-stage/leadStageRules");
        (runStageRules as Mock).mockRejectedValueOnce(new Error("db down"));
        const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
        const manager = new WorkerManager();

        await expect((manager as any).handleMaintenanceTick()).resolves.toBeUndefined();
        await (manager as any).handleMaintenanceTick();

        await vi.waitFor(() => expect(runStageRules).toHaveBeenCalledTimes(1));
        expect((manager as any).stageRulesInterval).toBe(5 * 60 * 1000);
        errorLog.mockRestore();
    });

    it("does not wait for the stage rules, and never runs two passes at once", async () => {
        const { runStageRules } = await import("@/modules/lead-stage/leadStageRules");
        let finish = () => {};
        (runStageRules as Mock).mockReturnValueOnce(new Promise((resolve) => { finish = () => resolve({ scored: 0 }); }));
        const manager = new WorkerManager() as any;

        await manager.handleMaintenanceTick();
        await vi.waitFor(() => expect(runStageRules).toHaveBeenCalledTimes(1));
        manager.lastStageRulesTick = 0;
        await manager.handleMaintenanceTick();
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(runStageRules).toHaveBeenCalledTimes(1);

        finish();
        await vi.waitFor(() => expect(manager.stageRulesRunning).toBe(false));
        manager.lastStageRulesTick = 0;
        await manager.handleMaintenanceTick();
        await vi.waitFor(() => expect(runStageRules).toHaveBeenCalledTimes(2));
    });
});
