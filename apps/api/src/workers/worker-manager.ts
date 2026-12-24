import { JobClaim, JobClaimLostError, JobQueue } from "@/lib/queue";
import { schedulerService } from "@/modules/scheduler/schedulerService";
import { worker } from "./job-processor";
import { processStats, recordHeartbeat } from "@/lib/serviceHeartbeat";
import { emailStats } from "@/lib/emailHealth";

function safeErrorType(error: unknown) {
    return error instanceof Error && error.name ? error.name : "UnknownError";
}

// The type name alone (e.g. "PrismaClientKnownRequestError") gives no way to tell
// intermittent, self-recovering failures apart from a real recurring bug - the
// message is what actually says which query/argument failed. Capped to avoid a
// giant Prisma pretty-printed query dump flooding logs on every occurrence.
function safeErrorMessage(error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return message.slice(0, 500).replace(/\s+/g, " ").trim();
}

export class WorkerManager {
    private isRunning: boolean = false;
    private idleDelay: number = 2000;
    private activeJobs: Set<string> = new Set();
    private activeExecutions: Map<string, Promise<void>> = new Map();
    private concurrencyLimit: number = parseInt(process.env['WORKER_CONCURRENCY'] || '5');
    private scheduleInterval: number = parseInt(process.env['SCHEDULE_INTERVAL_MS'] || '60000');
    private lastScheduleTick: number = 0;
    private lastSequenceTick: number = 0;
    private lastContentPublishTick: number = 0;
    private lastAutoReplyTick: number = 0;
    private lastCartAbandonTick: number = 0;
    private lastWaitingSequenceTick: number = 0;
    private lastStaleResetTick: number = 0;
    private lastMailboxSyncTick: number = 0;
    private lastImapSyncTick: number = 0;
    private lastWarmupTick: number = 0;
    private lastWarmupSeedTick: number = 0;
    private lastInstantlySyncTick: number = 0;
    private instantlySyncInterval: number = parseInt(process.env['INSTANTLY_SYNC_INTERVAL_MS'] || '21600000'); // 6 hours
    private lastOutboxTick: number = 0;
    private lastApprovalSweepTick: number = 0;
    private sequenceInterval: number = parseInt(process.env['SEQUENCE_PROCESS_INTERVAL_MS'] || '60000');
    private contentPublishInterval: number = 60 * 1000; // creator funnel posts publish within a minute of their time
    private autoReplyInterval: number = 10 * 1000; // keyword auto-replies go out within seconds of the comment/DM
    private cartAbandonInterval: number = 5 * 60 * 1000; // cart-abandon hours are whole hours, so 5 minutes is plenty
    private waitingSequenceInterval: number = 5 * 60 * 1000; // leads waiting for an email to start an extension-chosen sequence
    private staleResetInterval: number = 5 * 60 * 1000; // 5 minutes
    private mailboxSyncInterval: number = parseInt(process.env['GOOGLE_MAILBOX_WORKER_INTERVAL_MS'] || '600000'); // 10 minutes
    private imapSyncInterval: number = parseInt(process.env['IMAP_REPLY_SYNC_INTERVAL_MS'] || '600000'); // 10 minutes
    private warmupInterval: number = parseInt(process.env['GOOGLE_MAILBOX_WARMUP_INTERVAL_MS'] || '3600000'); // 1 hour
    private warmupSeedInterval: number = parseInt(process.env['WARMUP_SEED_INTERVAL_MS'] || '3600000'); // 1 hour
    private outboxInterval: number = parseInt(process.env['OUTBOX_RELAY_INTERVAL_MS'] || '2000'); // 2 seconds
    private approvalSweepInterval: number = parseInt(process.env['APPROVAL_SWEEP_INTERVAL_MS'] || '900000'); // 15 minutes
    private lastOverseerTick: number = 0;
    private overseerInterval: number = parseInt(process.env['OVERSEER_TICK_INTERVAL_MS'] || '1800000'); // 30 minutes
    private lastDomainWatchTick: number = 0;
    private domainWatchInterval: number = 24 * 60 * 60 * 1000; // daily
    private lastMailboxReputationTick = 0;
    private lastMailboxSwitchTick = 0;
    private lastCampaignHealthTick: number = 0;
    private campaignHealthInterval: number = 24 * 60 * 60 * 1000; // daily
    private lastSilentSunsetTick: number = 0;
    private silentSunsetInterval: number = 24 * 60 * 60 * 1000; // daily
    private lastDripLinkClickTick: number = 0;
    private dripLinkClickInterval: number = 5 * 60 * 1000;
    private lastDripWinBackTick: number = 0;
    private dripWinBackInterval: number = 24 * 60 * 60 * 1000; // daily
    private lastFacebookLeadsTick: number = 0;
    private facebookLeadsInterval: number = parseInt(process.env['FACEBOOK_LEADS_SYNC_INTERVAL_MS'] || '18000000'); // 5 hours
    private lastCustomDomainTick: number = 0;
    private customDomainInterval: number = parseInt(process.env['CUSTOM_DOMAIN_POLL_INTERVAL_MS'] || '300000'); // 5 minutes
    private lastShadowSignalReconcileTick: number = 0;
    private shadowSignalReconcileInterval: number = parseInt(process.env['SHADOW_SIGNAL_RECONCILE_INTERVAL_MS'] || '1800000'); // 30 minutes
    private lastLeadCheckTick: number = 0;
    private leadCheckInterval: number = 5 * 60 * 1000;
    private leadCheckRunning = false;
    private weeklyPulseRunning = false;
    private lastStageRulesTick: number = 0;
    private stageRulesInterval: number = 5 * 60 * 1000;
    private stageRulesRunning = false;
    private lastRetentionTick: number = 0;
    private retentionInterval: number = 24 * 60 * 60 * 1000; // daily
    private lastRenewalReminderTick: number = 0;
    private renewalReminderInterval: number = 6 * 60 * 60 * 1000;
    private lastYearlyCreditTick: number = 0;
    private yearlyCreditInterval: number = 60 * 60 * 1000; // hourly; grants are monthly, so a late tick loses nothing
    private lastInrPriceTick: number = 0;
    private inrPriceInterval: number = 24 * 60 * 60 * 1000; // daily, matching the published USD/INR rate
    private lastDigestHourSlot: number | null = null;
    private startedAt: Date = new Date();
    private lastHeartbeatTick: number = 0;
    private heartbeatInterval: number = 60 * 1000; // superadmin panel shows the worker stale after 3 missed beats

    async start() {
        if (this.isRunning) return;
        this.isRunning = true;
        console.log(`[Worker] Starting management loop (Concurrency: ${this.concurrencyLimit})`);

        while (this.isRunning) {
            try {
                // 1. Internal Scheduler & Watchdog Tick
                await this.handleMaintenanceTick();

                // 2. Job Dequeue (if capacity available)
                if (this.activeJobs.size < this.concurrencyLimit) {
                    const job = await JobQueue.dequeue();
                    // A job dequeued before shutdown began is already an owned
                    // claim and must run to completion rather than be stranded.
                    if (job) {
                        void this.executeJob({ jobId: job.id, version: job.version });
                        // Continue loop immediately to fill capacity
                        continue;
                    }
                }

                // 3. Idle wait
                await new Promise(resolve => setTimeout(resolve, this.idleDelay));
            } catch (error) {
                console.error(`[Worker] Loop error (${safeErrorType(error)}): ${safeErrorMessage(error)}`);
                await new Promise(resolve => setTimeout(resolve, 5000));
            }
        }
    }

    // Each maintenance sweep is marked done before it runs (by the caller) and its failure is logged, never rethrown.
    // A throw here would reach the loop's catch, which skips job dequeue for that pass, and because the sweep would
    // still be due on the next pass, one broken sweep would starve every sweep after it and all job processing.
    private async runSweep(label: string, work: () => Promise<void>) {
        try {
            await work();
        } catch (error) {
            console.error(`[Worker] ${label} sweep failed (${safeErrorType(error)}): ${safeErrorMessage(error)}`);
        }
    }

    private async handleMaintenanceTick() {
        const now = Date.now();

        if (now - this.lastHeartbeatTick >= this.heartbeatInterval) {
            this.lastHeartbeatTick = now;
            await this.runSweep("Heartbeat", async () => {
                // emailKeySet: whether this process can send the daily digest and approval reminders (1/0, never the key);
                // emailStats: how those sends went since start (see emailHealth.ts).
                await recordHeartbeat("worker", this.startedAt, { ...processStats(), activeJobs: this.activeJobs.size, emailKeySet: process.env["RESEND_API_KEY"] ? 1 : 0, ...emailStats() });
            });
        }

        // Run scheduler every minute
        if (now - this.lastScheduleTick >= this.scheduleInterval) {
            this.lastScheduleTick = now;
            await this.runSweep("Schedule", async () => {
                console.log("[Worker] Running internal scheduler tick...");
                await schedulerService.processDueSchedules();
            });
        }

        // Advance due CampaignSequence enrollments (nothing else drives this periodically -
        // see OPEN-32)
        if (now - this.lastSequenceTick >= this.sequenceInterval) {
            this.lastSequenceTick = now;
            await this.runSweep("Sequence", async () => {
                console.log("[Worker] Processing due sequence steps...");
                const { SequenceService } = await import("@/modules/email-campaigner/service/sequenceService");
                const results = await SequenceService.processDue({});
                if (results.length > 0) {
                    console.log(`[Worker] Processed ${results.length} due sequence step(s).`);
                }
            });
        }

        // Creator funnel: publish approved posts whose time has come (contentPublisher.ts).
        // Marked done before running and never rethrown, so a failure can't retry every loop.
        if (now - this.lastContentPublishTick >= this.contentPublishInterval) {
            this.lastContentPublishTick = now;
            try {
                const { publishDuePosts } = await import("@/modules/creator-funnel/contentPublisher");
                const posts = await publishDuePosts(new Date(now));
                if (posts.published > 0 || posts.failed > 0) {
                    console.log(`[Worker] Content posts: ${posts.published} published, ${posts.failed} failed.`);
                }
            } catch (error) {
                console.error(`[Worker] Content publishing failed (${safeErrorType(error)}): ${safeErrorMessage(error)}`);
            }
        }

        // Creator funnel: send queued keyword auto-replies (keywordTriggers.ts). Same rule as above:
        // marked done before running and never rethrown.
        if (now - this.lastAutoReplyTick >= this.autoReplyInterval) {
            this.lastAutoReplyTick = now;
            try {
                const { sendPendingAutoReplies } = await import("@/modules/creator-funnel/keywordTriggers");
                await sendPendingAutoReplies(new Date(now));
            } catch (error) {
                console.error(`[Worker] Keyword auto-replies failed (${safeErrorType(error)}): ${safeErrorMessage(error)}`);
            }
        }

        // Creator funnel: hand unpaid checkouts to their product's cart-abandon sequence
        // (checkoutHooks.ts). Same rule as above: marked done before running and never rethrown.
        if (now - this.lastCartAbandonTick >= this.cartAbandonInterval) {
            this.lastCartAbandonTick = now;
            try {
                const { processAbandonedCarts } = await import("@/modules/creator-funnel/checkoutHooks");
                await processAbandonedCarts(new Date(now));
            } catch (error) {
                console.error(`[Worker] Cart-abandon hand-off failed (${safeErrorType(error)}): ${safeErrorMessage(error)}`);
            }
        }

        // Sequences chosen in the Chrome extension for leads that had no email yet: start the ones
        // whose lead has an email now. Same rule as above: marked done before running, never rethrown.
        if (now - this.lastWaitingSequenceTick >= this.waitingSequenceInterval) {
            this.lastWaitingSequenceTick = now;
            try {
                const { enrollWaitingSequences } = await import("@/services/extensionLeadCaptureService");
                const enrolled = await enrollWaitingSequences();
                if (enrolled > 0) console.log(`[Worker] Started ${enrolled} sequence(s) chosen in the extension.`);
            } catch (error) {
                console.error(`[Worker] Extension sequence sweep failed (${safeErrorType(error)}): ${safeErrorMessage(error)}`);
            }
        }

        // Fix [HIGH-2]: Reset stale jobs every 5 minutes
        if (now - this.lastStaleResetTick >= this.staleResetInterval) {
            this.lastStaleResetTick = now;
            await this.runSweep("StaleReset", async () => {
                console.log("[Worker] Running stale job watchdog...");
                const resetCount = await JobQueue.resetStaleJobs();
                if (resetCount > 0) {
                    console.log(`[Worker] Watchdog reset ${resetCount} stuck jobs.`);
                }
            });
        }

        if (now - this.lastMailboxSyncTick >= this.mailboxSyncInterval) {
            this.lastMailboxSyncTick = now;
            await this.runSweep("MailboxSync", async () => {
                console.log("[Worker] Syncing due Google mailboxes...");
                const { renewDueGoogleMailboxWatches, syncDueGoogleMailboxes } = await import("@/modules/email-campaigner/service/googleMailboxService");
                const renewals = await renewDueGoogleMailboxWatches();
                const renewedCount = renewals.filter((result) => result.renewed).length;
                if (renewedCount > 0) {
                    console.log(`[Worker] Renewed ${renewedCount} Gmail mailbox watches.`);
                }
                const results = await syncDueGoogleMailboxes();
                if (results.length > 0) {
                    console.log(`[Worker] Synced ${results.length} Google mailboxes.`);
                }
            });
        }

        if (now - this.lastImapSyncTick >= this.imapSyncInterval) {
            this.lastImapSyncTick = now;
            await this.runSweep("ImapSync", async () => {
                console.log("[Worker] Syncing due IMAP mailboxes for reply detection...");
                const { syncDueImapMailboxes } = await import("@/modules/email-campaigner/service/imapMailboxService");
                const results = await syncDueImapMailboxes();
                if (results.length > 0) {
                    console.log(`[Worker] Synced ${results.length} IMAP mailbox(es).`);
                }
            });
        }

        if (now - this.lastWarmupTick >= this.warmupInterval) {
            this.lastWarmupTick = now;
            await this.runSweep("Warmup", async () => {
                console.log("[Worker] Advancing mailbox warmup state...");
                const { advanceMailboxWarmup } = await import("@/modules/email-campaigner/service/googleMailboxService");
                const result = await advanceMailboxWarmup();
                if (result.count > 0) {
                    console.log(`[Worker] Advanced warmup for ${result.count} mailboxes.`);
                }
            });
        }

        // Instantly warm-up state and health, read back per tracked sending domain. Silent when the flag is off
        // or no team has a key (the sync itself checks both).
        if (process.env["INSTANTLY_WARMUP_ENABLED"] && now - this.lastInstantlySyncTick >= this.instantlySyncInterval) {
            this.lastInstantlySyncTick = now;
            await this.runSweep("InstantlySync", async () => {
                const { syncAllInstantlyWarmup } = await import("@/modules/instantly-warmup/service");
                const result = await syncAllInstantlyWarmup();
                if (result.rows > 0) {
                    console.log(`[Worker] Synced Instantly warm-up for ${result.rows} domain(s).`);
                }
            });
        }

        // The seed exchange sends from customer mailboxes to platform seed inboxes and auto-replies from them.
        // Synthetic engagement like this can get a domain permanently listed on Validity's Heatwave blocklist,
        // so it only runs when an operator sets WARMUP_SEED_EXCHANGE=on. Inbox placement checks
        // (inboxPlacementCheck.ts) use their own PLACEMENT inboxes and do not need it.
        if (process.env["WARMUP_SEED_EXCHANGE"] === "on" && now - this.lastWarmupSeedTick >= this.warmupSeedInterval) {
            this.lastWarmupSeedTick = now;
            await this.runSweep("WarmupSeed", async () => {
                console.log("[Worker] Sending warmup seed traffic...");
                const { sendWarmupSeedTraffic } = await import("@/modules/email-campaigner/service/warmupSeedService");
                const result = await sendWarmupSeedTraffic();
                if (result.sent > 0) {
                    console.log(`[Worker] Sent warmup seed traffic for ${result.sent} mailbox(es).`);
                }
            });
        }

        if (now - this.lastOutboxTick >= this.outboxInterval) {
            this.lastOutboxTick = now;
            await this.runSweep("Outbox", async () => {
                const { OutboxService } = await import("@/lib/outboxService");
                const relayedCount = await OutboxService.relayPendingEvents(50);
                if (relayedCount > 0) {
                    console.log(`[Worker] Relayed ${relayedCount} outbox event(s).`);
                }
            });
        }

        if (now - this.lastApprovalSweepTick >= this.approvalSweepInterval) {
            this.lastApprovalSweepTick = now;
            await this.runSweep("ApprovalSweep", async () => {
                const { ApprovalService } = await import("@/modules/governance/ApprovalService");
                // Warn approvers about soon-to-expire requests BEFORE denying the
                // already-expired ones, so a reviewer gets a heads-up rather than
                // finding a campaign silently auto-denied (F-07).
                const warnedCount = await ApprovalService.warnExpiringApprovals();
                if (warnedCount > 0) {
                    console.log(`[Worker] Warned ${warnedCount} approver(s) about soon-to-expire approval request(s).`);
                }
                const deniedCount = await ApprovalService.autoDenyExpiredApprovals();
                if (deniedCount > 0) {
                    console.log(`[Worker] Auto-denied ${deniedCount} expired QUEUED-tier approval request(s).`);
                }
            });
            // Its own sweep: a failed email must not hold back auto-deny.
            await this.runSweep("ApprovalNudge", async () => {
                const { sendApprovalNudges } = await import("@/modules/governance/approvalNudges");
                const result = await sendApprovalNudges();
                if (result.emails || result.failed) {
                    console.log(`[Worker] Approval reminders: ${result.teams} team(s), ${result.emails} email(s), ${result.failed} failed.`);
                }
            });
        }

        if (now - this.lastOverseerTick >= this.overseerInterval) {
            this.lastOverseerTick = now;
            await this.runSweep("Overseer", async () => {
                const { evaluateBreakers } = await import("@/modules/overseer/breakerService");
                const breakerResult = await evaluateBreakers();
                if (breakerResult.tripped > 0) {
                    console.log(`[Worker] Circuit breaker tripped OPEN for ${breakerResult.tripped} team(s) out of ${breakerResult.teamsEvaluated} evaluated.`);
                }

                const { processOverseerTick } = await import("./handlers/overseerHandler");
                const result = await processOverseerTick();
                if (result.nudgesCreated > 0) {
                    console.log(`[Worker] Overseer flagged ${result.nudgesCreated} stalled enrollment(s) out of ${result.candidates} candidate(s).`);
                }

                const { detectProviderDegradation } = await import("@/modules/overseer/overseerSignalService");
                const shadowResult = await detectProviderDegradation();
                if (shadowResult.signalsOpened > 0) {
                    console.log(`[Worker] OverseerSignal opened ${shadowResult.signalsOpened} provider-degradation signal(s).`);
                }

            });
        }

        if (now - this.lastDomainWatchTick >= this.domainWatchInterval) {
            this.lastDomainWatchTick = now;
            await this.runSweep("DomainWatch", async () => {
                const { runDomainWatch } = await import("@/modules/overseer/domainWatch");
                const result = await runDomainWatch();
                if (result.alarms > 0) {
                    console.log(`[Worker] DomainWatch raised ${result.alarms} alarm(s) across ${result.domainsChecked} sending domain(s).`);
                }
            });
        }

        if (now - this.lastMailboxReputationTick >= this.domainWatchInterval) {
            this.lastMailboxReputationTick = now;
            await this.runSweep("MailboxReputation", async () => {
                const { runMailboxReputationWatch } = await import("@/modules/overseer/mailboxReputation");
                const checked = await runMailboxReputationWatch();
                if (checked) console.log("[Worker] Mailbox reputation evaluated " + checked + " mailbox(es).");
            });
        }

        if (now - this.lastMailboxSwitchTick >= 5 * 60_000) {
            this.lastMailboxSwitchTick = now;
            await this.runSweep("MailboxSwitch", async () => {
                const { progressMailboxSwitches } = await import("@/modules/overseer/mailboxReputationActions");
                await progressMailboxSwitches();
            });
        }

        if (now - this.lastCampaignHealthTick >= this.campaignHealthInterval) {
            this.lastCampaignHealthTick = now;
            await this.runSweep("CampaignHealth", async () => {
                const { runCampaignHealth } = await import("@/modules/overseer/campaignHealth");
                const result = await runCampaignHealth();
                if (result.nudgesCreated > 0) {
                    console.log(`[Worker] CampaignHealth raised ${result.nudgesCreated} nudge(s) across ${result.sequencesChecked} live sequence(s).`);
                }
            });
        }

        if (now - this.lastSilentSunsetTick >= this.silentSunsetInterval) {
            this.lastSilentSunsetTick = now;
            await this.runSweep("SilentSunset", async () => {
                const { runSilentSunset } = await import("@/modules/email-campaigner/service/silentSunset");
                const result = await runSilentSunset();
                if (result.enrollmentsExited > 0) {
                    console.log(`[Worker] SilentSunset exited ${result.enrollmentsExited} silent enrollment(s) across ${result.campaignsChecked} campaign(s).`);
                }
            });
        }

        if (now - this.lastDripLinkClickTick >= this.dripLinkClickInterval) {
            this.lastDripLinkClickTick = now;
            await this.runSweep("DripLinkClick", async () => {
                const { runLinkClickTrigger } = await import("@/modules/playbooks/dripTriggers");
                const result = await runLinkClickTrigger();
                if (result.enrolled > 0) console.log(`[Worker] Drip link-click follow-up started for ${result.enrolled} lead(s).`);
            });
        }

        if (now - this.lastDripWinBackTick >= this.dripWinBackInterval) {
            this.lastDripWinBackTick = now;
            await this.runSweep("DripWinBack", async () => {
                const { runWinBackTrigger } = await import("@/modules/playbooks/dripTriggers");
                const result = await runWinBackTrigger();
                if (result.enrolled > 0) console.log(`[Worker] Win-back started for ${result.enrolled} quiet contact(s).`);
            });
        }

        if (now - this.lastFacebookLeadsTick >= this.facebookLeadsInterval) {
            this.lastFacebookLeadsTick = now;
            await this.runSweep("FacebookLeads", async () => {
                console.log("[Worker] Syncing due Facebook/Instagram Lead Ads sources...");
                const { syncDueFacebookLeadSources } = await import("./handlers/facebook-leads-worker");
                const results = await syncDueFacebookLeadSources();
                const synced = results.reduce((sum, r: any) => sum + (r.synced || 0), 0);
                if (synced > 0) {
                    console.log(`[Worker] Synced ${synced} Facebook lead(s) across ${results.length} form(s).`);
                }
            });
        }

        if (now - this.lastCustomDomainTick >= this.customDomainInterval) {
            this.lastCustomDomainTick = now;
            await this.runSweep("CustomDomain", async () => {
                const { pollPendingCustomDomains } = await import("@/modules/branding/customDomainPoller");
                const results = await pollPendingCustomDomains();
                if (results.length > 0) {
                    console.log(`[Worker] ${results.length} custom domain(s) changed status: ${results.map(r => `${r.domain}=${r.status}`).join(", ")}`);
                }
            });
        }

        if (now - this.lastShadowSignalReconcileTick >= this.shadowSignalReconcileInterval) {
            this.lastShadowSignalReconcileTick = now;
            await this.runSweep("ShadowSignalReconcile", async () => {
                const { reconcileOrphanedShadowSignals } = await import("./handlers/shadowSignalReconciliationWorker");
                const result = await reconcileOrphanedShadowSignals();
                if (result.matched > 0) {
                    console.log(`[Worker] Reconciled ${result.matched} previously-orphaned Netjana signal(s) out of ${result.scanned} scanned.`);
                }
            });
        }

        // Daily Action Inbox digest: once per clock hour (keyed on the hour itself rather than
        // an interval, which drifts and could skip the one hour that matters). The service
        // only sends during 08:00-08:59 local and is idempotent via DigestLog.
        // Marked done before running and never rethrown, so a failure can't retry every loop
        // or starve the retention sweep below.
        const hourSlot = Math.floor(now / (60 * 60 * 1000));
        if (hourSlot !== this.lastDigestHourSlot) {
            this.lastDigestHourSlot = hourSlot;
            try {
                const { runDailyDigest } = await import("@/modules/inbox/dailyDigestService");
                const result = await runDailyDigest(new Date(now));
                if (result.sent > 0 || result.failed > 0) {
                    console.log(`[Worker] Daily digest: sent ${result.sent}, failed ${result.failed}, skipped ${result.skippedEmpty} empty.`);
                }
            } catch (error) {
                console.error(`[Worker] Daily digest failed (${safeErrorType(error)}): ${safeErrorMessage(error)}`);
            }

            // Weekly Growth Pulse email: sends on Monday from 9:00 to 12:59 local, once per person and team (WeeklyPulseLog).
            // Not awaited: the emails go out one after another, and this loop also starts the jobs.
            if (!this.weeklyPulseRunning) {
                this.weeklyPulseRunning = true;
                void this.runSweep("WeeklyPulse", async () => {
                    const { runWeeklyPulse } = await import("@/modules/growth/weeklyPulseService");
                    const result = await runWeeklyPulse(new Date(now));
                    if (result.sent > 0 || result.alreadySent > 0 || result.failed > 0) {
                        console.log(`[Worker] Weekly growth email: sent ${result.sent}, already sent ${result.alreadySent}, failed ${result.failed}, skipped ${result.skippedTeams} team(s) with nothing to report.`);
                    }
                }).finally(() => { this.weeklyPulseRunning = false; });
            }

            // activation_first_campaign_sent (productEvents.ts); never throws.
            const { sweepFirstCampaignSends } = await import("@/lib/analytics/productEvents");
            const activated = await sweepFirstCampaignSends();
            if (activated > 0) console.log(`[Worker] Activation events: ${activated} team(s) sent their first campaign email.`);

            // Creator funnel: daily Meta token check per connected social account (socialTokenHealth.ts).
            try {
                const { checkSocialTokens } = await import("@/modules/creator-funnel/socialTokenHealth");
                const tokens = await checkSocialTokens(new Date(now));
                if (tokens.needsReconnect > 0 || tokens.warned > 0) {
                    console.log(`[Worker] Social tokens: ${tokens.needsReconnect} need reconnecting, ${tokens.warned} expiring soon.`);
                }
            } catch (error) {
                console.error(`[Worker] Social token check failed (${safeErrorType(error)}): ${safeErrorMessage(error)}`);
            }
        }

        // Log-table retention (roadmap 3.2 / I-08). Dry run unless
        // RETENTION_ENABLED=true. Kept last, and the sweep never throws, so a
        // failing table can't starve the ticks above or retry every loop.
        // Indian plan prices follow the day's USD/INR rate (inrPricing.ts). Also runs on worker start,
        // so a deploy applies a price change at once. A failed rate fetch keeps the current prices.
        // Customers pay Razorpay plans by hand, so they are reminded before the period ends (renewalReminders.ts).
        // Emails customers, so it stays off until RENEWAL_REMINDERS_ENABLED=true.
        if (process.env["RENEWAL_REMINDERS_ENABLED"] === "true" && now - this.lastRenewalReminderTick >= this.renewalReminderInterval) {
            this.lastRenewalReminderTick = now;
            await this.runSweep("RenewalReminders", async () => {
                const { sendRenewalReminders } = await import("@/modules/billing/service/renewalReminders");
                const sent = await sendRenewalReminders(new Date(now));
                if (sent > 0) console.log(`[Worker] Renewal reminders: ${sent} sent.`);
            });
        }

        // Yearly subscriptions are paid once and credited monthly (yearlyCredits.ts).
        if (now - this.lastYearlyCreditTick >= this.yearlyCreditInterval) {
            this.lastYearlyCreditTick = now;
            await this.runSweep("YearlyCredits", async () => {
                const { grantDueYearlyCredits } = await import("@/modules/billing/service/yearlyCredits");
                const granted = await grantDueYearlyCredits(new Date(now));
                if (granted > 0) console.log(`[Worker] Yearly plans: ${granted} monthly credit grant(s) made.`);
            });
        }

        if (now - this.lastInrPriceTick >= this.inrPriceInterval) {
            this.lastInrPriceTick = now;
            await this.runSweep("InrPrices", async () => {
                const { refreshInrPlanPrices } = await import("@/modules/billing/service/inrPricing");
                const { rate, prices } = await refreshInrPlanPrices();
                console.log(`[Worker] INR plan prices set at USD/INR ${rate}: ${JSON.stringify(prices)}`);
            });
        }

        // Works out Pass, Review or Reject for leads that are new or changed (leadCheckService.ts).
        // With the team's switch on, a first message waits for Pass (leadGate.ts); this sweep makes it due again.
        // Not awaited: Jev can take half a minute, and this loop also starts the jobs.
        if (!this.leadCheckRunning && now - this.lastLeadCheckTick >= this.leadCheckInterval) {
            this.lastLeadCheckTick = now;
            this.leadCheckRunning = true;
            void this.runSweep("LeadCheck", async () => {
                const { runLeadChecks } = await import("@/modules/lead-check/leadCheckService");
                const { checked, waiting } = await runLeadChecks(new Date(now));
                if (checked > 0) console.log(`[Worker] Lead check: ${checked} checked, ${waiting} waiting for Jev.`);
            }).finally(() => { this.leadCheckRunning = false; });
        }

        // For teams that score leads by points: raises and cools them as points come in and fade (leadStageRules.ts).
        // Not awaited, for the same reason as the lead check.
        if (!this.stageRulesRunning && now - this.lastStageRulesTick >= this.stageRulesInterval) {
            this.lastStageRulesTick = now;
            this.stageRulesRunning = true;
            void this.runSweep("StageRules", async () => {
                const { runStageRules } = await import("@/modules/lead-stage/leadStageRules");
                const { scored } = await runStageRules(new Date(now));
                if (scored > 0) console.log(`[Worker] Stage rules: ${scored} leads scored again.`);
            }).finally(() => { this.stageRulesRunning = false; });
        }

        if (now - this.lastRetentionTick >= this.retentionInterval) {
            this.lastRetentionTick = now;
            await this.runSweep("Retention", async () => {
                const { runRetentionSweep } = await import("./handlers/retentionSweep");
                await runRetentionSweep();
            });
        }
    }

    private claimKey(claim: JobClaim) {
        return JSON.stringify([claim.jobId, claim.version]);
    }

    private async executeJob(claim: JobClaim) {
        const key = this.claimKey(claim);
        this.activeJobs.add(key);
        const execution = (async () => {
            try {
                console.log(`[Worker] Executing job ${claim.jobId} (claim ${claim.version}).`);
                await worker.performJob(claim);
            } catch (error) {
                if (error instanceof JobClaimLostError) {
                    console.info(`[Worker] Job ${claim.jobId} claim was superseded; stopping stale worker.`);
                    return;
                }
                console.error(`[Worker] Job ${claim.jobId} execution failed (${safeErrorType(error)}): ${safeErrorMessage(error)}`);
            } finally {
                this.activeJobs.delete(key);
                this.activeExecutions.delete(key);
            }
        })();
        this.activeExecutions.set(key, execution);
        return execution;
    }

    async stop() {
        console.log("[Worker] Stopping loop...");
        this.isRunning = false;

        if (this.activeExecutions.size > 0) {
            console.log(`[Worker] Draining ${this.activeExecutions.size} active job claims...`);
            await Promise.allSettled(Array.from(this.activeExecutions.values()));
        }
        console.log("[Worker] Shutdown complete.");
    }
}

export const workerManager = new WorkerManager();

