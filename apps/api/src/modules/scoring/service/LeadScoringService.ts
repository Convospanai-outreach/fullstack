
import type { Prisma } from "@prisma/client";
import type { EngagementFacts } from "@/lib/ai/jev";
import { isBlockedOnChannel, isDoNotContactStatus } from "@/lib/leadOptOut";
import { evidenceFor } from "@/modules/lead-stage/leadEvidence";
import { HOT_POINTS, WARM_POINTS, decideStage, intentOf, type StageDecision } from "@/modules/lead-stage/leadPoints";
import { moveLeadStage, usesStageRules } from "@/modules/lead-stage/leadStage";
import type { BatchScoreResult, LeadIntentScore, ScoreExplanation, ScoringConfig } from "../types";

type ScoringInput = {
    dwellTimeMinutes: number;
    emailClicks: number;
    socialMentions: number;
    emailOpens?: number; // opened but never clicked
    initialProfileFit?: number;
};

// Mail apps open many emails on their own, so an open is a weak sign: a quarter of a click.
const OPEN_AS_CLICKS = 0.25;

function opensContribution(opens: number, config: ScoringConfig) {
    return normalize(opens * OPEN_AS_CLICKS, config.normalization.emailClicksMax) * config.weights.emailClicks;
}

const SCORED_LEAD = {
    id: true,
    teamId: true,
    status: true,
    consentObtained: true,
    dwellTimeMinutes: true,
    emailClicks: true,
    socialMentions: true,
    intentScore: true,
    pipelineState: true,
    hotAt: true,
    pipelineStateChangedAt: true,
    fullName: true,
    email: true,
    company: true,
    jobTitle: true,
    isEnriched: true,
    value: true,
    updatedAt: true,
} satisfies Prisma.LeadSelect;
const SCORED_EMAIL = { openedAt: true, clickedAt: true, createdAt: true } satisfies Prisma.EmailSelect;

type Tier = "HOT" | "WARM" | "COLD";
type ScoredLead = Prisma.LeadGetPayload<{ select: typeof SCORED_LEAD }>;
type ScoredEmail = Prisma.EmailGetPayload<{ select: typeof SCORED_EMAIL }>;
type Scored = {
    /** 0 to 1, for Lead.intentScore. */
    score: number;
    /** For Lead.leadScore. */
    points: number;
    tier: Tier;
    step: { to: Tier; cause: "POINTS" | "FORM"; why: string } | null;
    /** What Jev is asked about before a move up. */
    facts: EngagementFacts;
    explanation: ScoreExplanation;
};

const TIERS = ["COLD", "WARM", "HOT"];
const isUp = (from: string, to: string) => TIERS.indexOf(to) > TIERS.indexOf(from);

const defaultConfig: ScoringConfig = {
    weights: {
        dwellTime: 0.4,
        emailClicks: 0.35,
        socialMentions: 0.25,
    },
    normalization: {
        dwellTimeMax: 20,
        emailClicksMax: 20,
        socialMentionsMax: 10,
    },
    thresholds: {
        hot: 0.7,
        warm: 0.4,
    }
};

function cloneConfig(config: ScoringConfig): ScoringConfig {
    return {
        weights: { ...config.weights },
        normalization: { ...config.normalization },
        thresholds: { ...config.thresholds },
    };
}

function calculateInitialProfileFit(lead: {
    fullName?: string | null;
    email?: string | null;
    company?: string | null;
    jobTitle?: string | null;
    isEnriched?: boolean | null;
    value?: number | null;
}) {
    const profileFields = [lead.fullName, lead.email, lead.company, lead.jobTitle];
    const profileCompleteness = profileFields.filter(Boolean).length / profileFields.length;
    const enrichmentSignal = lead.isEnriched ? 0.2 : 0;
    const valueSignal = (lead.value ?? 0) > 0 ? 0.1 : 0;
    return clamp01(profileCompleteness * 0.7 + enrichmentSignal + valueSignal);
}

function clamp01(value: number) {
    if (Number.isNaN(value)) return 0;
    return Math.max(0, Math.min(1, value));
}

function normalize(value: number, max: number) {
    return clamp01(value / max);
}

function tierForScore(score: number, config: ScoringConfig): "HOT" | "WARM" | "COLD" {
    return score >= config.thresholds.hot ? "HOT" : score >= config.thresholds.warm ? "WARM" : "COLD";
}

// Which caller-queue tier, if any, a freshly scored lead belongs in. A lead is queued as HOT when it moves into
// HOT, and as WARM when its score is in the WARM tier and it is still COLD or WARM. The state check matters: the
// WARM stage is also what a lead gets for being emailed, so the score tier, not the stage, decides who is queued.
export function callerQueueTier(
    finalTier: "HOT" | "WARM" | "COLD",
    currentState: string,
    newPipelineState: string | null
): "HOT" | "WARM" | null {
    if (newPipelineState === "HOT") return "HOT";
    if (finalTier === "WARM" && (currentState === "COLD" || currentState === "WARM")) return "WARM";
    return null;
}

/** The hour the lead opens most of our emails, or null when none was opened. */
function mostCommonOpenHour(emails: ScoredEmail[]): number | null {
    const hours = emails.filter(e => e.openedAt).map(e => new Date(e.openedAt!).getHours());
    if (!hours.length) return null;
    const counts = hours.reduce((acc, h) => {
        acc[h] = (acc[h] || 0) + 1;
        return acc;
    }, {} as Record<number, number>);
    return Number(Object.keys(counts).reduce((a, b) => counts[Number(a)] > counts[Number(b)] ? a : b));
}

function sanitizeScoringInput(input: ScoringInput) {
    return {
        dwellTimeMinutes: Math.max(0, Number.isFinite(input.dwellTimeMinutes) ? input.dwellTimeMinutes : 0),
        emailClicks: Math.max(0, Math.trunc(Number.isFinite(input.emailClicks) ? input.emailClicks : 0)),
        socialMentions: Math.max(0, Math.trunc(Number.isFinite(input.socialMentions) ? input.socialMentions : 0)),
        emailOpens: Math.max(0, Math.trunc(Number.isFinite(input.emailOpens ?? 0) ? input.emailOpens ?? 0 : 0)),
        initialProfileFit: clamp01(Number.isFinite(input.initialProfileFit ?? 0) ? input.initialProfileFit ?? 0 : 0),
    };
}

function computeScore(rawInput: ScoringInput, config: ScoringConfig): LeadIntentScore {
    const input = sanitizeScoringInput(rawInput);
    const normDwell = normalize(input.dwellTimeMinutes, config.normalization.dwellTimeMax);
    const normClicks = normalize(input.emailClicks, config.normalization.emailClicksMax);
    const normMentions = normalize(input.socialMentions, config.normalization.socialMentionsMax);
    const hasEngagementSignals = input.dwellTimeMinutes > 0 || input.emailClicks > 0 || input.socialMentions > 0;
    const freshLeadPrior = hasEngagementSignals ? 0 : Math.min(config.thresholds.warm - 0.01, input.initialProfileFit * 0.35);

    // Opens are added on top and are not an "engagement signal" above, so an open never removes the starting score.
    const score = clamp01(
        normDwell * config.weights.dwellTime +
        normClicks * config.weights.emailClicks +
        normMentions * config.weights.socialMentions +
        opensContribution(input.emailOpens, config) +
        freshLeadPrior
    );

    const tier =
        score >= config.thresholds.hot
            ? "HOT"
            : score >= config.thresholds.warm
                ? "WARM"
                : "COLD";

    const confidence = clamp01(
        (Number(Boolean(input.dwellTimeMinutes)) +
            Number(Boolean(input.emailClicks)) +
            Number(Boolean(input.socialMentions))) / 3
    );

    return {
        score,
        tier,
        breakdown: {
            dwellTimeContribution: normDwell * config.weights.dwellTime,
            emailClicksContribution: normClicks * config.weights.emailClicks,
            socialMentionsContribution: normMentions * config.weights.socialMentions,
        },
        confidence
    };
}

function buildExplanation(leadId: string, rawInput: ScoringInput, config: ScoringConfig): ScoreExplanation {
    const input = sanitizeScoringInput(rawInput);
    const normDwell = normalize(input.dwellTimeMinutes, config.normalization.dwellTimeMax);
    const normClicks = normalize(input.emailClicks, config.normalization.emailClicksMax);
    const normMentions = normalize(input.socialMentions, config.normalization.socialMentionsMax);
    const hasEngagementSignals = input.dwellTimeMinutes > 0 || input.emailClicks > 0 || input.socialMentions > 0;
    const freshLeadPrior = hasEngagementSignals ? 0 : Math.min(config.thresholds.warm - 0.01, input.initialProfileFit * 0.35);

    const score = computeScore(input, config);

    return {
        leadId,
        finalScore: score.score,
        tier: score.tier,
        summary: `Lead scored ${score.tier} with ${(score.score * 100).toFixed(0)}% intent confidence.`,
        factors: [
            {
                name: "Dwell Time",
                rawValue: input.dwellTimeMinutes,
                normalizedValue: normDwell,
                weight: config.weights.dwellTime,
                contribution: normDwell * config.weights.dwellTime,
                explanation: "Time spent engaging on owned properties."
            },
            {
                name: "Email Clicks",
                rawValue: input.emailClicks,
                normalizedValue: normClicks,
                weight: config.weights.emailClicks,
                contribution: normClicks * config.weights.emailClicks,
                explanation: "Click-through engagement on outbound emails."
            },
            ...(input.emailOpens ? [{
                name: "Email Opens",
                rawValue: input.emailOpens,
                normalizedValue: normalize(input.emailOpens * OPEN_AS_CLICKS, config.normalization.emailClicksMax),
                weight: config.weights.emailClicks,
                contribution: opensContribution(input.emailOpens, config),
                explanation: "Opened but not clicked. A weak sign, as many opens are automatic."
            }] : []),
            {
                name: "Social Mentions",
                rawValue: input.socialMentions,
                normalizedValue: normMentions,
                weight: config.weights.socialMentions,
                contribution: normMentions * config.weights.socialMentions,
                explanation: "Social proof and external engagement signals."
            },
            {
                name: "Initial Profile Fit",
                rawValue: input.initialProfileFit,
                normalizedValue: input.initialProfileFit,
                weight: 0.35,
                contribution: freshLeadPrior,
                explanation: "Conservative starting signal from known lead details before engagement exists."
            }
        ],
        dataQuality: {
            completeness: score.confidence,
            recency: 1,
            confidenceLevel: score.confidence > 0.7 ? "HIGH" : score.confidence > 0.4 ? "MEDIUM" : "LOW"
        },
        scoredAt: new Date()
    };
}

function explainPoints(leadId: string, { points, parts }: StageDecision): ScoreExplanation {
    return {
        leadId,
        finalScore: intentOf(points),
        tier: points >= HOT_POINTS ? "HOT" : points >= WARM_POINTS ? "WARM" : "COLD",
        summary: `${points} points. ${WARM_POINTS} are Warm, ${HOT_POINTS} are Hot. Points halve every 30 days.`,
        factors: parts.map((part) => ({
            name: part.name,
            rawValue: part.points,
            normalizedValue: part.points / 100,
            weight: 1,
            contribution: part.points / 100,
            explanation: part.text,
        })),
        dataQuality: { completeness: 1, recency: 1, confidenceLevel: "HIGH" },
        scoredAt: new Date(),
    };
}

export class LeadScoringService {
    private config: ScoringConfig = cloneConfig(defaultConfig);

    async calculateIntentScore(input: any) {
        const payload = {
            dwellTimeMinutes: Number(input?.dwellTimeMinutes ?? input?.dwellTime ?? 0),
            emailClicks: Number(input?.emailClicks ?? 0),
            socialMentions: Number(input?.socialMentions ?? 0)
        };
        return computeScore(payload, this.config);
    }

    async generateExplanation(leadId: string, input: any) {
        const payload = {
            dwellTimeMinutes: Number(input?.dwellTimeMinutes ?? input?.dwellTime ?? 0),
            emailClicks: Number(input?.emailClicks ?? 0),
            socialMentions: Number(input?.socialMentions ?? 0)
        };
        return buildExplanation(leadId, payload, this.config);
    }

    async scoreAndPersist(leadId: string) {
        const { prisma } = await import("@/lib/db");
        const lead = await prisma.lead.findUnique({ where: { id: leadId }, select: SCORED_LEAD });
        if (!lead) throw new Error("Lead not found");
        return (await this.persistScore(lead, await usesStageRules(lead.teamId))).explanation;
    }

    async batchScoreLeads(teamId: string) {
        const { prisma } = await import("@/lib/db");
        const leads = await prisma.lead.findMany({ where: { teamId }, select: SCORED_LEAD });
        const rulesOn = await usesStageRules(teamId);

        const errors: Array<{ leadId: string; error: string }> = [];
        let totalScore = 0;
        let successful = 0;
        const tiers = { HOT: 0, WARM: 0, COLD: 0 };

        for (const lead of leads) {
            try {
                const { score, tier } = await this.persistScore(lead, rulesOn);
                totalScore += score;
                successful++;
                tiers[tier]++;
            } catch (error: any) {
                errors.push({ leadId: lead.id, error: error?.message ?? "Failed" });
            }
        }

        const result: BatchScoreResult = {
            totalProcessed: leads.length,
            successful,
            failed: leads.length - successful,
            averageScore: successful ? totalScore / successful : 0,
            tierDistribution: { hot: tiers.HOT, warm: tiers.WARM, cold: tiers.COLD },
            errors
        };

        return result;
    }

    /** Why the lead has the score it has. Null when the team has no such lead. Reads only. */
    async explainLead(leadId: string, teamId: string): Promise<ScoreExplanation | null> {
        const { prisma } = await import("@/lib/db");
        const lead = await prisma.lead.findFirst({ where: { id: leadId, teamId }, select: SCORED_LEAD });
        if (!lead) return null;
        const emails = await prisma.email.findMany({ where: { leadId }, select: SCORED_EMAIL });
        return ((await usesStageRules(teamId)) ? await this.scoreByPoints(lead, emails) : await this.scoreByEngagement(lead, emails)).explanation;
    }

    /** Before the stage rules: weighted counts propose a stage. */
    private async scoreByEngagement(lead: ScoredLead, emails: ScoredEmail[]): Promise<Scored> {
        const { buildEngagementFacts } = await import("./engagementGate");
        // Real engagement source of truth: the tracking pixel/click-redirect writes Email.openedAt/clickedAt.
        // Lead.emailClicks has no real writer in production, so take whichever is higher.
        const input = {
            dwellTimeMinutes: lead.dwellTimeMinutes ?? 0,
            emailClicks: Math.max(lead.emailClicks ?? 0, emails.filter((email) => email.clickedAt).length),
            socialMentions: lead.socialMentions ?? 0,
            emailOpens: emails.filter((email) => email.openedAt && !email.clickedAt).length,
            initialProfileFit: calculateInitialProfileFit(lead)
        };
        // intentScore is also written by netjanaIntelService via monotonic-max — mirror that here so an
        // ordinary re-score (e.g. on campaign enrollment) can never silently downgrade a signal-qualified lead.
        const score = Math.max(computeScore(input, this.config).score, lead.intentScore ?? 0);
        const tier = tierForScore(score, this.config);
        const goesUp = tier === "HOT" ? ["COLD", "WARM"].includes(lead.pipelineState) : tier === "WARM" && lead.pipelineState === "COLD";
        return {
            score,
            points: Math.round(score * 100),
            tier,
            step: goesUp ? { to: tier, cause: "POINTS", why: `engagement score ${Math.round(score * 100)} of 100` } : null,
            facts: buildEngagementFacts(lead, emails, input.emailClicks),
            explanation: buildExplanation(lead.id, input, this.config),
        };
    }

    /** With the stage rules: what the lead did, in points that fade (lead-stage/leadPoints.ts). */
    private async scoreByPoints(lead: ScoredLead, emails: ScoredEmail[]): Promise<Scored> {
        const { buildPointsFacts } = await import("./engagementGate");
        const evidence = (await evidenceFor([lead.id])).get(lead.id)!;
        const decision = decideStage(lead, evidence, new Date());
        return {
            score: intentOf(decision.points),
            points: decision.points,
            tier: decision.points >= HOT_POINTS ? "HOT" : decision.points >= WARM_POINTS ? "WARM" : "COLD",
            step: decision.step,
            facts: buildPointsFacts(lead, emails, evidence),
            explanation: explainPoints(lead.id, decision),
        };
    }

    private async persistScore(lead: ScoredLead, rulesOn: boolean): Promise<Scored> {
        const { prisma } = await import("@/lib/db");
        const leadId = lead.id;
        if (!rulesOn && !lead.consentObtained) {
            // Soft fail: score with available data, don't block
            console.warn(`[LeadScoring] Lead ${leadId} has no consent — scoring with defaults.`);
        }

        const emails = await prisma.email.findMany({ where: { leadId }, select: SCORED_EMAIL });
        const scored = rulesOn ? await this.scoreByPoints(lead, emails) : await this.scoreByEngagement(lead, emails);
        const currentState = lead.pipelineState;

        // The score only proposes a move up. Jev decides whether the behaviour is real interest, and the lead
        // moves one stage at a time (see engagementGate). A blocked lead is not queued for a caller either.
        // A form is an act of the lead, not a guess, and cooling down needs no judge.
        let step = scored.step;
        if (step?.cause === "POINTS" && isUp(currentState, step.to)) {
            const { gateStagePromotion } = await import("./engagementGate");
            const allowed = lead.teamId
                ? await gateStagePromotion({ leadId, teamId: lead.teamId, currentState, candidate: step.to, facts: scored.facts })
                : null;
            step = allowed ? { ...step, to: allowed as Tier } : null;
        }
        // Jev takes seconds, and the lead may have asked us to stop meanwhile.
        const statusNow = async () => (await prisma.lead.findUnique({ where: { id: leadId }, select: { status: true } }))?.status;
        const goesUp = rulesOn && step !== null && isUp(currentState, step.to);
        const status = goesUp ? await statusNow() : undefined;
        if (goesUp && isDoNotContactStatus(status)) step = null;
        const promotionBlocked = Boolean(scored.step) && !step;

        // 1. Churn risk — a rule-based heuristic on score + staleness, not a trained model.
        // Uses pipelineStateChangedAt (not updatedAt), which resets on every prisma write.
        let churnRisk = 0.12;
        const staleRef = lead.pipelineStateChangedAt || lead.hotAt;
        const daysSinceStateChange = staleRef ? (Date.now() - new Date(staleRef).getTime()) / (1000 * 60 * 60 * 24) : 0;
        if ((step?.to ?? currentState) === "WARM" && daysSinceStateChange > 14) {
            churnRisk = 0.65 + Math.min(0.3, (daysSinceStateChange - 14) * 0.02);
        } else if (scored.score < 0.2) {
            churnRisk = 0.85;
        } else if (scored.tier === "HOT") {
            churnRisk = 0.08;
        } else {
            churnRisk = Math.min(0.95, 0.12 + (daysSinceStateChange * 0.03));
        }

        // 2. Cohort label — a rule-based bucket on score/staleness, not literal K-means clustering.
        let clusterLabel = "NEW";
        if (scored.tier === "HOT") {
            clusterLabel = "HIGH_VALUE";
        } else if (scored.score < 0.3 && daysSinceStateChange > 30) {
            clusterLabel = "DORMANT";
        } else if (scored.score >= 0.3 && churnRisk > 0.5) {
            clusterLabel = "AT_RISK";
        }

        const data: Prisma.LeadUpdateInput = {
            intentScore: scored.score,
            leadScore: scored.points,
            lastScoredAt: new Date(),
            churnRisk,
            clusterLabel,
        };

        // Optimal Reach Hour: only set when there's real email-open data to derive it from.
        // A fabricated fallback here would be shown to reps as a confident recommendation (see
        // LeadDetail.tsx/caller/page.tsx), so leaving it unset until real data exists is safer
        // than guessing — OPEN-72.
        const sendHour = mostCommonOpenHour(emails);
        if (sendHour !== null) data.optimalSendHour = sendHour;

        // Only from the stage the score was made for: a stage saved while Jev was answering is kept.
        // Cooling also needs a lead nobody saved since: an interested reply on a Hot lead does not change the stage.
        const coolsDown = step && !isUp(currentState, step.to);
        const moved = step && lead.teamId
            ? (await moveLeadStage(prisma, { leadId, teamId: lead.teamId, ...step, from: currentState, data, ...(coolsDown ? { where: { updatedAt: lead.updatedAt } } : goesUp ? { where: { status } } : {}) })).moved
            : false;
        if (!moved && rulesOn) {
            // A faded point is no edit of the lead: it keeps its place in the lists, and its audience check stays valid.
            await prisma.lead.updateMany({ where: { id: leadId, updatedAt: lead.updatedAt }, data: { ...data, updatedAt: lead.updatedAt } as Prisma.LeadUpdateManyMutationInput });
        } else if (!moved) {
            await prisma.lead.update({ where: { id: leadId }, data });
        }

        // Auto-enqueue HOT and WARM leads to the caller coordination queue. One that cooled down waits behind the hot ones.
        // Nobody calls a lead that asked us not to.
        const queueTier = promotionBlocked ? null : callerQueueTier(scored.tier, currentState, moved ? step!.to : null);
        try {
            if (queueTier && !isBlockedOnChannel(await statusNow(), "PHONE")) {
                const { CallerService } = await import("@/modules/caller/CallerService");
                await CallerService.ensureQueueEntry(leadId, queueTier);
            } else if (moved && coolsDown) {
                await prisma.meetingCoordinationQueue.updateMany({ where: { leadId, status: "PENDING", priority: { gt: 0 } }, data: { priority: 0 } });
            }
        } catch (qErr) {
            console.warn(`[LeadScoring] Failed to update the caller queue for lead ${leadId}:`, qErr);
        }

        return scored;
    }

    getConfig() {
        return cloneConfig(this.config);
    }

    updateWeights(weights: Partial<ScoringConfig["weights"]>) {
        this.config = {
            ...this.config,
            weights: {
                ...this.config.weights,
                ...weights
            }
        };
    }
}

export const leadScoringService = new LeadScoringService();
