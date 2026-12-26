import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({
    prisma: {
        lead: {
            findUnique: vi.fn(),
            findFirst: vi.fn(),
            findMany: vi.fn(),
            update: vi.fn(),
            updateMany: vi.fn(),
        },
        email: {
            findMany: vi.fn(),
        },
        organizationPolicy: {
            findUnique: vi.fn(),
        },
        meetingCoordinationQueue: {
            updateMany: vi.fn(),
        },
    },
}));

vi.mock("@/modules/lead-stage/leadEvidence", () => ({ evidenceFor: vi.fn() }));

vi.mock("@/modules/caller/CallerService", () => ({
    CallerService: {
        ensureQueueEntry: vi.fn(),
    },
}));

// The Jev judgment is tested in engagementGate.test.ts. Here the gate is a stub that approves what the score proposes.
vi.mock("../engagementGate", () => ({
    gateStagePromotion: vi.fn(async ({ candidate }: { candidate: string | null }) => candidate),
    buildEngagementFacts: vi.fn(() => ({ facts: true })),
    buildPointsFacts: vi.fn(() => ({ points: true })),
}));

import { prisma } from "@/lib/db";
import { gateStagePromotion } from "../engagementGate";
import { CallerService } from "@/modules/caller/CallerService";
import { evidenceFor } from "@/modules/lead-stage/leadEvidence";
import { LeadScoringService, callerQueueTier } from "../LeadScoringService";

describe("LeadScoringService", () => {
    let service: LeadScoringService;

    beforeEach(() => {
        vi.clearAllMocks();
        service = new LeadScoringService();
        (prisma.organizationPolicy.findUnique as any).mockResolvedValue(null);
        // The stage is read again just before it is written. Unless a test says so, nobody changed it in between.
        (prisma.lead.findFirst as any).mockImplementation(async () => {
            const lead = await (prisma.lead.findUnique as any).mock.results.at(-1)?.value
                ?? (await (prisma.lead.findMany as any).mock.results.at(-1)?.value)?.[0];
            return { pipelineState: lead.pipelineState, hotAt: lead.hotAt };
        });
    });

    describe("calculateIntentScore", () => {
        it("scores maxed-out engagement as HOT", async () => {
            const result = await service.calculateIntentScore({
                dwellTimeMinutes: 20,
                emailClicks: 20,
                socialMentions: 10,
            });

            expect(result.score).toBeCloseTo(1.0, 5);
            expect(result.tier).toBe("HOT");
        });

        it("scores zero engagement as COLD", async () => {
            const result = await service.calculateIntentScore({
                dwellTimeMinutes: 0,
                emailClicks: 0,
                socialMentions: 0,
            });

            expect(result.score).toBe(0);
            expect(result.tier).toBe("COLD");
        });
    });

    describe("generateExplanation", () => {
        it("builds a factor breakdown with a human-readable summary", async () => {
            const explanation = await service.generateExplanation("lead-1", {
                dwellTimeMinutes: 20,
                emailClicks: 0,
                socialMentions: 0,
            });

            expect(explanation.leadId).toBe("lead-1");
            expect(explanation.factors).toHaveLength(4);
            expect(explanation.summary).toContain("intent confidence");
        });
    });

    describe("scoreAndPersist", () => {
        it("throws when the lead doesn't exist", async () => {
            (prisma.lead.findUnique as any).mockResolvedValue(null);

            await expect(service.scoreAndPersist("lead-1")).rejects.toThrow("Lead not found");
        });

        it("persists a low churn risk and promotes a hot lead to the caller queue", async () => {
            (prisma.lead.findUnique as any).mockResolvedValue({
                id: "lead-1",
                teamId: "team-1",
                consentObtained: true,
                dwellTimeMinutes: 20,
                emailClicks: 20,
                socialMentions: 10,
                pipelineState: "COLD",
                hotAt: null,
                pipelineStateChangedAt: null,
                fullName: "Jane Doe",
                email: "jane@example.com",
                company: "Acme",
                jobTitle: "CEO",
                isEnriched: true,
                value: 10000,
            });
            (prisma.email.findMany as any).mockResolvedValue([]);
            (prisma.lead.update as any).mockResolvedValue({});

            await service.scoreAndPersist("lead-1");

            const data = (prisma.lead.update as any).mock.calls[0][0].data;
            expect(data.churnRisk).toBeCloseTo(0.08, 5);
            expect(data.pipelineState).toBe("HOT");
            expect(data.hotAt).toBeInstanceOf(Date);
            expect(CallerService.ensureQueueEntry).toHaveBeenCalledWith("lead-1", "HOT");
        });

        it("does not move or queue a lead the engagement judge declines to promote, but still records the score", async () => {
            (gateStagePromotion as any).mockResolvedValueOnce(null);
            (prisma.lead.findUnique as any).mockResolvedValue({
                id: "lead-1", teamId: "team-1", consentObtained: true, dwellTimeMinutes: 20, emailClicks: 20, socialMentions: 10,
                pipelineState: "COLD", hotAt: null, pipelineStateChangedAt: null,
                fullName: "Jane Doe", email: "jane@example.com", company: "Acme", jobTitle: "CEO", isEnriched: true, value: 10000,
            });
            (prisma.email.findMany as any).mockResolvedValue([]);
            (prisma.lead.update as any).mockResolvedValue({});

            await service.scoreAndPersist("lead-1");

            const data = (prisma.lead.update as any).mock.calls[0][0].data;
            expect(gateStagePromotion).toHaveBeenCalledWith(expect.objectContaining({ leadId: "lead-1", teamId: "team-1", currentState: "COLD", candidate: "HOT" }));
            expect(data.pipelineState).toBeUndefined();
            expect(data.pipelineStateChangedAt).toBeUndefined();
            expect(data.hotAt).toBeUndefined();
            expect(data.leadScore).toBeGreaterThan(0);
            expect(CallerService.ensureQueueEntry).not.toHaveBeenCalled();
        });

        it("moves only the one stage the judge allows (COLD to WARM), even when the score says HOT", async () => {
            (gateStagePromotion as any).mockResolvedValueOnce("WARM");
            (prisma.lead.findUnique as any).mockResolvedValue({
                id: "lead-1", teamId: "team-1", consentObtained: true, dwellTimeMinutes: 20, emailClicks: 20, socialMentions: 10,
                pipelineState: "COLD", hotAt: null, pipelineStateChangedAt: null,
                fullName: "Jane Doe", email: "jane@example.com", company: "Acme", jobTitle: "CEO", isEnriched: true, value: 10000,
            });
            (prisma.email.findMany as any).mockResolvedValue([]);
            (prisma.lead.update as any).mockResolvedValue({});

            await service.scoreAndPersist("lead-1");

            const data = (prisma.lead.update as any).mock.calls[0][0].data;
            expect(data.pipelineState).toBe("WARM");
            expect(data.hotAt).toBeUndefined();
            expect(CallerService.ensureQueueEntry).not.toHaveBeenCalled();
        });

        it("queues a WARM-scored lead that an email send has already moved to the WARM stage", async () => {
            (prisma.lead.findUnique as any).mockResolvedValue({
                id: "lead-1", teamId: "team-1", consentObtained: true, dwellTimeMinutes: 0, emailClicks: 0, socialMentions: 0,
                intentScore: 0.5, pipelineState: "WARM", hotAt: null, pipelineStateChangedAt: null,
                fullName: null, email: null, company: null, jobTitle: null, isEnriched: false, value: 0,
            });
            (prisma.email.findMany as any).mockResolvedValue([]);
            (prisma.lead.update as any).mockResolvedValue({});

            await service.scoreAndPersist("lead-1");

            expect(CallerService.ensureQueueEntry).toHaveBeenCalledWith("lead-1", "WARM");
        });

        it("does not queue a WARM-scored lead that is already with a caller", async () => {
            (prisma.lead.findUnique as any).mockResolvedValue({
                id: "lead-1", teamId: "team-1", consentObtained: true, dwellTimeMinutes: 0, emailClicks: 0, socialMentions: 0,
                intentScore: 0.5, pipelineState: "COORDINATING", hotAt: null, pipelineStateChangedAt: null,
                fullName: null, email: null, company: null, jobTitle: null, isEnriched: false, value: 0,
            });
            (prisma.email.findMany as any).mockResolvedValue([]);
            (prisma.lead.update as any).mockResolvedValue({});

            await service.scoreAndPersist("lead-1");

            expect(CallerService.ensureQueueEntry).not.toHaveBeenCalled();
        });

        it("never fabricates optimalSendHour when there's no real email-open data (OPEN-72)", async () => {
            (prisma.lead.findUnique as any).mockResolvedValue({
                id: "lead-1",
                teamId: "team-1",
                consentObtained: true,
                dwellTimeMinutes: 5,
                emailClicks: 1,
                socialMentions: 0,
                intentScore: 0,
                pipelineState: "COLD",
                hotAt: null,
                pipelineStateChangedAt: null,
                fullName: null,
                email: null,
                company: null,
                jobTitle: null,
                isEnriched: false,
                value: 0,
            });
            (prisma.email.findMany as any).mockResolvedValue([]);
            (prisma.lead.update as any).mockResolvedValue({});

            await service.scoreAndPersist("lead-1");

            const data = (prisma.lead.update as any).mock.calls[0][0].data;
            expect("optimalSendHour" in data).toBe(false);
        });

        it("derives optimal send hour from the most common email-open hour", async () => {
            (prisma.lead.findUnique as any).mockResolvedValue({
                id: "lead-1",
                teamId: "team-1",
                consentObtained: true,
                dwellTimeMinutes: 5,
                emailClicks: 1,
                socialMentions: 0,
                pipelineState: "COLD",
                hotAt: null,
                pipelineStateChangedAt: null,
                fullName: null,
                email: null,
                company: null,
                jobTitle: null,
                isEnriched: false,
                value: 0,
            });
            (prisma.email.findMany as any).mockResolvedValue([
                { openedAt: new Date(2026, 0, 1, 9, 0, 0), clickedAt: null },
                { openedAt: new Date(2026, 0, 2, 9, 30, 0), clickedAt: null },
                { openedAt: new Date(2026, 0, 3, 14, 0, 0), clickedAt: null },
            ]);
            (prisma.lead.update as any).mockResolvedValue({});

            await service.scoreAndPersist("lead-1");

            const data = (prisma.lead.update as any).mock.calls[0][0].data;
            expect(data.optimalSendHour).toBe(9);
        });

        it("counts real Email.clickedAt rows as engagement even when Lead.emailClicks was never written (OPEN-68)", async () => {
            (prisma.lead.findUnique as any).mockResolvedValue({
                id: "lead-1",
                teamId: "team-1",
                consentObtained: true,
                dwellTimeMinutes: 0,
                emailClicks: 0,
                socialMentions: 0,
                intentScore: 0,
                pipelineState: "COLD",
                hotAt: null,
                pipelineStateChangedAt: null,
                fullName: null,
                email: null,
                company: null,
                jobTitle: null,
                isEnriched: false,
                value: 0,
            });
            (prisma.email.findMany as any).mockResolvedValue([
                { openedAt: new Date(2026, 0, 1, 9, 0, 0), clickedAt: new Date(2026, 0, 1, 9, 5, 0) },
            ]);
            (prisma.lead.update as any).mockResolvedValue({});

            await service.scoreAndPersist("lead-1");

            const data = (prisma.lead.update as any).mock.calls[0][0].data;
            expect(data.intentScore).toBeGreaterThan(0);
        });

        it("counts an open as a quarter of a click, and only once when the email was also clicked (OPEN-68)", async () => {
            const lead = {
                id: "lead-1", teamId: "team-1", consentObtained: true, dwellTimeMinutes: 0, emailClicks: 0, socialMentions: 0,
                intentScore: 0, pipelineState: "COLD", hotAt: null, pipelineStateChangedAt: null, fullName: "A", email: "a@x.com",
                company: "A", jobTitle: "A", isEnriched: true, value: 0,
            };
            const at = new Date(2026, 0, 1, 9, 0, 0);
            const scoreOf = async (emails: unknown[]) => {
                (prisma.lead.findUnique as any).mockResolvedValue(lead);
                (prisma.email.findMany as any).mockResolvedValue(emails);
                (prisma.lead.update as any).mockClear().mockResolvedValue({});
                await service.scoreAndPersist("lead-1");
                return (prisma.lead.update as any).mock.calls[0][0].data.intentScore as number;
            };
            const none = await scoreOf([{ openedAt: null, clickedAt: null, createdAt: at }]);
            const opened = await scoreOf([{ openedAt: at, clickedAt: null, createdAt: at }]);
            const clicked = await scoreOf([{ openedAt: at, clickedAt: at, createdAt: at }]);
            const unopenedClick = await scoreOf([{ openedAt: null, clickedAt: at, createdAt: at }]);
            expect(none).toBeGreaterThan(0); // the profile-fit starting score stays when all we have is an open
            expect(opened - none).toBeCloseTo(0.25 * 0.35 / 20, 6);
            expect(clicked).toBe(unopenedClick);
        });

        it("never lowers intentScore below a prior externally-set value (OPEN-69)", async () => {
            (prisma.lead.findUnique as any).mockResolvedValue({
                id: "lead-1",
                teamId: "team-1",
                consentObtained: true,
                dwellTimeMinutes: 0,
                emailClicks: 0,
                socialMentions: 0,
                intentScore: 0.8,
                pipelineState: "COLD",
                hotAt: null,
                pipelineStateChangedAt: null,
                fullName: null,
                email: null,
                company: null,
                jobTitle: null,
                isEnriched: false,
                value: 0,
            });
            (prisma.email.findMany as any).mockResolvedValue([]);
            (prisma.lead.update as any).mockResolvedValue({});

            await service.scoreAndPersist("lead-1");

            const data = (prisma.lead.update as any).mock.calls[0][0].data;
            expect(data.intentScore).toBe(0.8);
            expect(data.leadScore).toBe(80);
            expect(data.pipelineState).toBe("HOT");
        });
    });

    describe("a stage saved while Jev was answering", () => {
        it("is kept: only the score is written, and nobody is queued", async () => {
            (prisma.lead.findUnique as any).mockResolvedValue({
                id: "lead-1", teamId: "team-1", consentObtained: true, dwellTimeMinutes: 20, emailClicks: 20, socialMentions: 10,
                pipelineState: "WARM", hotAt: null, pipelineStateChangedAt: null, value: 0,
            });
            (prisma.email.findMany as any).mockResolvedValue([]);
            (prisma.lead.findFirst as any).mockResolvedValue({ pipelineState: "CLOSED_LOST", hotAt: null });

            await service.scoreAndPersist("lead-1");

            expect(prisma.lead.update).toHaveBeenCalledTimes(1);
            const data = (prisma.lead.update as any).mock.calls[0][0].data;
            expect(data.leadScore).toBe(100);
            expect(data.pipelineState).toBeUndefined();
            expect(CallerService.ensureQueueEntry).not.toHaveBeenCalled();
        });
    });

    describe("with the stage rules on", () => {
        const readAt = new Date("2026-12-20T08:00:00Z");
        const now = () => new Date();
        const lead = (over: object = {}) => ({
            id: "lead-1", teamId: "team-1", status: "CONTACTED", consentObtained: true, dwellTimeMinutes: 20, emailClicks: 20, socialMentions: 10,
            intentScore: 0.9, pipelineState: "COLD", hotAt: null, pipelineStateChangedAt: null, value: 0, updatedAt: readAt, ...over,
        });
        const given = (row: object, evidence: object = {}) => {
            (prisma.organizationPolicy.findUnique as any).mockResolvedValue({ usesStageRules: true });
            (prisma.email.findMany as any).mockResolvedValue([]);
            (prisma.lead.update as any).mockResolvedValue({});
            (prisma.lead.updateMany as any).mockResolvedValue({ count: 1 });
            (prisma.lead.findUnique as any).mockResolvedValue(row);
            (evidenceFor as any).mockResolvedValue(new Map([["lead-1", { clicks: [], invitationAt: null, signalAt: null, form: false, moves: [], ...evidence }]]));
        };
        const twoClicks = () => ({ clicks: [{ at: now(), secondsAfterSend: 900 }, { at: now(), secondsAfterSend: 900 }] });
        const written = () => (prisma.lead.update as any).mock.calls[0][0].data;

        it("counts points and moves up when Jev agrees, whatever the old score said", async () => {
            given(lead(), twoClicks());

            const explanation = await service.scoreAndPersist("lead-1");

            expect(gateStagePromotion).toHaveBeenCalledWith(expect.objectContaining({ currentState: "COLD", candidate: "WARM", facts: { points: true } }));
            expect(written()).toMatchObject({ leadScore: 30, intentScore: 0.4, pipelineState: "WARM" });
            expect(written().leadActivities.create).toMatchObject({ type: "STAGE_CHANGED", title: "Cold to Warm: 30 points: clicked links in 2 emails" });
            expect(explanation.factors).toEqual([expect.objectContaining({ name: "Email clicks", contribution: 0.3 })]);
            expect(CallerService.ensureQueueEntry).toHaveBeenCalledWith("lead-1", "WARM");
        });

        it("writes only the points when Jev does not agree, and the lead does not look edited", async () => {
            given(lead(), twoClicks());
            (gateStagePromotion as any).mockResolvedValueOnce(null);

            await service.scoreAndPersist("lead-1");

            expect(prisma.lead.update).not.toHaveBeenCalled();
            expect(prisma.lead.updateMany).toHaveBeenCalledWith({
                where: { id: "lead-1", updatedAt: readAt },
                data: expect.objectContaining({ leadScore: 30, updatedAt: readAt }),
            });
            expect(CallerService.ensureQueueEntry).not.toHaveBeenCalled();
        });

        it("moves a lead that filled in a form to Warm without asking Jev", async () => {
            given(lead(), { form: true });

            await service.scoreAndPersist("lead-1");

            expect(gateStagePromotion).not.toHaveBeenCalled();
            expect(written()).toMatchObject({ pipelineState: "WARM", leadScore: 0 });
        });

        it("cools a lead down without asking Jev, and puts it behind the hot ones in the call queue", async () => {
            given(lead({ pipelineState: "HOT" }), { moves: [{ from: "COLD", to: "WARM", cause: "POINTS" }, { from: "WARM", to: "HOT", cause: "POINTS" }], ...twoClicks() });

            await service.scoreAndPersist("lead-1");

            expect(gateStagePromotion).not.toHaveBeenCalled();
            expect(written().pipelineState).toBe("WARM");
            // Not when the lead was saved in between, for example by an interested reply.
            expect((prisma.lead.update as any).mock.calls[0][0].where).toMatchObject({ pipelineState: "HOT", updatedAt: readAt });
            expect(prisma.meetingCoordinationQueue.updateMany).toHaveBeenCalledWith({ where: { leadId: "lead-1", status: "PENDING", priority: { gt: 0 } }, data: { priority: 0 } });
        });

        it.each(["DNC", "unsubscribed"])("never sends a lead with status %s to the callers", async (status) => {
            given(lead({ status }), twoClicks());

            await service.scoreAndPersist("lead-1");

            expect(gateStagePromotion).not.toHaveBeenCalled();
            expect(CallerService.ensureQueueEntry).not.toHaveBeenCalled();
        });

        it("neither raises nor queues a lead that opted out while Jev was answering", async () => {
            given(lead(), twoClicks());
            (gateStagePromotion as any).mockImplementationOnce(async ({ candidate }: { candidate: string }) => {
                (prisma.lead.findUnique as any).mockResolvedValue({ status: "UNSUBSCRIBED" });
                return candidate;
            });

            await service.scoreAndPersist("lead-1");

            expect(prisma.lead.update).not.toHaveBeenCalled();
            expect(CallerService.ensureQueueEntry).not.toHaveBeenCalled();
        });

        it("does not queue a lead that opted out while its new stage was saved", async () => {
            given(lead(), twoClicks());
            (prisma.lead.update as any).mockImplementationOnce(async () => {
                (prisma.lead.findUnique as any).mockResolvedValue({ status: "UNSUBSCRIBED" });
                return {};
            });

            await service.scoreAndPersist("lead-1");

            // Raised only over the status it was allowed for.
            expect((prisma.lead.update as any).mock.calls[0][0].where).toMatchObject({ pipelineState: "COLD", status: "CONTACTED" });
            expect(CallerService.ensureQueueEntry).not.toHaveBeenCalled();
        });

        it("explains the points without writing anything", async () => {
            given(lead(), twoClicks());
            (prisma.lead.findFirst as any).mockResolvedValue(lead());

            expect(await service.explainLead("lead-1", "team-1")).toMatchObject({ finalScore: 0.4, tier: "WARM" });
            expect(prisma.lead.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "lead-1", teamId: "team-1" } }));
            expect(prisma.lead.update).not.toHaveBeenCalled();
            expect(prisma.lead.updateMany).not.toHaveBeenCalled();
        });
    });

    describe("batchScoreLeads", () => {
        it("aggregates tier distribution and average score across the team's leads", async () => {
            (prisma.lead.findMany as any).mockResolvedValue([
                { id: "lead-1", teamId: "team-1", consentObtained: true, dwellTimeMinutes: 20, emailClicks: 20, socialMentions: 10, pipelineState: "COLD", hotAt: null, pipelineStateChangedAt: null, fullName: "A", email: "a@x.com", company: "A", jobTitle: "A", isEnriched: true, value: 10000 },
                { id: "lead-2", teamId: "team-1", consentObtained: true, dwellTimeMinutes: 0, emailClicks: 0, socialMentions: 0, pipelineState: "COLD", hotAt: null, pipelineStateChangedAt: null, fullName: null, email: null, company: null, jobTitle: null, isEnriched: false, value: 0 },
            ]);
            (prisma.email.findMany as any).mockResolvedValue([]);
            (prisma.lead.update as any).mockResolvedValue({});

            const result = await service.batchScoreLeads("team-1");

            expect(prisma.lead.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { teamId: "team-1" } }));
            expect(result.totalProcessed).toBe(2);
            expect(result.successful).toBe(2);
            expect(result.tierDistribution).toEqual({ hot: 1, warm: 0, cold: 1 });
            expect(result.averageScore).toBeCloseTo(0.5, 5);
            expect(CallerService.ensureQueueEntry).toHaveBeenCalledWith("lead-1", "HOT");
        });

        it("records a per-lead error and keeps processing the rest of the batch", async () => {
            (prisma.lead.findMany as any).mockResolvedValue([
                { id: "lead-1", teamId: "team-1", consentObtained: true, dwellTimeMinutes: 0, emailClicks: 0, socialMentions: 0, pipelineState: "COLD", hotAt: null, pipelineStateChangedAt: null, fullName: null, email: null, company: null, jobTitle: null, isEnriched: false, value: 0 },
            ]);
            (prisma.email.findMany as any).mockResolvedValue([]);
            (prisma.lead.update as any).mockRejectedValue(new Error("db down"));

            const result = await service.batchScoreLeads("team-1");

            expect(result).toMatchObject({ successful: 0, failed: 1 });
            expect(result.errors).toEqual([{ leadId: "lead-1", error: "db down" }]);
        });
    });
});

describe("callerQueueTier", () => {
    it("queues a lead that moves into HOT as HOT", () => {
        expect(callerQueueTier("HOT", "WARM", "HOT")).toBe("HOT");
    });

    it("queues a WARM-scored lead that is COLD or WARM as WARM", () => {
        expect(callerQueueTier("WARM", "COLD", "WARM")).toBe("WARM");
        expect(callerQueueTier("WARM", "WARM", null)).toBe("WARM");
    });

    it("never queues a COLD-scored lead, however far it is in the pipeline", () => {
        expect(callerQueueTier("COLD", "WARM", null)).toBeNull();
    });

    it("does not queue leads a caller already has or that are finished", () => {
        for (const state of ["COORDINATING", "MEETING_CONFIRMED", "COMPLETED", "CLOSED_WON", "CLOSED_LOST"]) {
            expect(callerQueueTier("WARM", state, null)).toBeNull();
        }
    });

    it("does not re-queue a lead that is already HOT unless it just moved into HOT", () => {
        expect(callerQueueTier("HOT", "HOT", null)).toBeNull();
    });
});
