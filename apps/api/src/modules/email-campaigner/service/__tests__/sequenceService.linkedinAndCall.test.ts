import { describe, expect, it, vi, beforeEach } from "vitest";

const mockDb: any = vi.hoisted(() => ({
    campaignSequence: {},
    sequenceStep: { findFirst: vi.fn(), findUnique: vi.fn() },
    sequenceEdge: { count: vi.fn().mockResolvedValue(0), findFirst: vi.fn() },
    sequenceStepRun: { findUnique: vi.fn(), update: vi.fn() },
    sequenceEnrollment: { findUnique: vi.fn(), update: vi.fn() },
    lead: { findUnique: vi.fn() },
    team: { findUnique: vi.fn(), update: vi.fn() },
    job: { create: vi.fn() },
    teamMember: { findMany: vi.fn() },
}));

vi.mock("@/lib/db", () => ({ prisma: mockDb }));
vi.mock("@/modules/lead-check/leadGate", () => ({ leadGate: async () => ({ go: true }) }));
vi.mock("@/modules/email-campaigner", () => ({ emailService: {} }));
vi.mock("../googleMailboxService", () => ({
    assertMailboxCanSend: vi.fn(),
    isSuppressed: vi.fn(),
}));
vi.mock("@/lib/crm/leadStageTransitions", () => ({
    advanceLeadAfterEmailSent: vi.fn().mockResolvedValue({ leadStageChanged: true }),
}));
vi.mock("@/services/WhatsAppService", () => ({ WhatsAppService: { sendMessage: vi.fn() } }));
vi.mock("@/modules/whatsapp/ConsentService", () => ({ ConsentService: { validateConsent: vi.fn() } }));
vi.mock("@/modules/whatsapp/TemplateGuard", () => ({ TemplateGuard: { validateMessage: vi.fn(), recordMessageSent: vi.fn() } }));
vi.mock("@/modules/whatsapp/wabaCredentials", () => ({ getTeamWabaConfig: vi.fn() }));
vi.mock("@/modules/analytics/service/PipelineService", () => ({
    PipelineService: { createTask: vi.fn() },
}));
vi.mock("@/modules/caller/CallerService", () => ({
    CallerService: { ensureQueueEntry: vi.fn() },
}));

import { SequenceService } from "../sequenceService";
import { PipelineService } from "@/modules/analytics/service/PipelineService";
import { CallerService } from "@/modules/caller/CallerService";

function baseRun(overrides: any = {}) {
    return {
        id: "run-1",
        teamId: "team-1",
        leadId: "lead-1",
        enrollmentId: "enrollment-1",
        campaignId: "campaign-1",
        step: { stepType: "LI_INVITE", body: "Would love to connect" },
        enrollment: {
            lead: { id: "lead-1", linkedIn: "https://linkedin.com/in/lead-1", phone: "+15550001", status: "NEW", pipelineState: "COLD" },
            sequence: {},
            campaign: { ownerId: "user-1" },
        },
        ...overrides,
    };
}

describe("SequenceService.executeRun - LinkedIn step types", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockDb.sequenceStepRun.update.mockResolvedValue({});
        mockDb.sequenceEnrollment.update.mockResolvedValue({});
        mockDb.sequenceStep.findFirst.mockResolvedValue(null);
        (PipelineService.createTask as any).mockResolvedValue({});
    });

    it("fails non-retryably when the lead has no LinkedIn URL", async () => {
        const run = baseRun({ enrollment: { ...baseRun().enrollment, lead: { id: "lead-1", linkedIn: null } } });
        mockDb.sequenceStepRun.findUnique.mockResolvedValue(run);

        const result = await SequenceService.executeRun({ runId: "run-1" });

        expect(result).toEqual({ runId: "run-1", status: "FAILED", errorCode: "MISSING_LINKEDIN_URL" });
        expect(PipelineService.createTask).not.toHaveBeenCalled();
    });

    it.each(["LI_INVITE", "LI_CHAT", "LI_VISIT", "LI_WITHDRAW", "LI_VOICE", "CHAT_MESSAGE", "VISIT_PROFILE"])(
        "hands %s off to a human task instead of failing as UNSUPPORTED_STEP_TYPE",
        async (stepType) => {
            const run = baseRun({ step: { stepType, body: "Hi!" } });
            mockDb.sequenceStepRun.findUnique.mockResolvedValue(run);

            const result = await SequenceService.executeRun({ runId: "run-1" });

            expect(PipelineService.createTask).toHaveBeenCalledWith(
                expect.objectContaining({ teamId: "team-1", userId: "user-1", leadId: "lead-1", sequenceStepRunId: "run-1" })
            );
            expect(result.status).toBe("AWAITING_MANUAL_REVIEW");
        }
    );

    it("gives the task to the team owner when the campaign has no owner (OPEN-363)", async () => {
        mockDb.teamMember.findMany.mockResolvedValue([{ userId: "owner-1", role: "owner" }]);
        const run = baseRun({ step: { stepType: "LI_INVITE", body: "Hi!" } });
        run.enrollment = { ...run.enrollment, campaign: { ownerId: null } };
        mockDb.sequenceStepRun.findUnique.mockResolvedValue(run);

        const result = await SequenceService.executeRun({ runId: "run-1" });

        expect(PipelineService.createTask).toHaveBeenCalledWith(expect.objectContaining({ userId: "owner-1", sequenceStepRunId: "run-1" }));
        expect(result.status).toBe("AWAITING_MANUAL_REVIEW");
    });

    it("queues no job: the step waits on its task and on the step run the extension lists", async () => {
        const run = baseRun({ step: { stepType: "LI_CHAT", body: "Hey there, quick note." } });
        mockDb.sequenceStepRun.findUnique.mockResolvedValue(run);

        const result = await SequenceService.executeRun({ runId: "run-1" });

        expect(mockDb.job.create).not.toHaveBeenCalled();
        expect(PipelineService.createTask).toHaveBeenCalledTimes(1);
        expect(mockDb.sequenceStepRun.update).toHaveBeenCalledWith(
            expect.objectContaining({ where: { id: "run-1" }, data: expect.objectContaining({ status: "AWAITING_MANUAL_REVIEW" }) })
        );
        expect(result.status).toBe("AWAITING_MANUAL_REVIEW");
    });
});

describe("SequenceService.executeRun - CALL step", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockDb.sequenceStepRun.update.mockResolvedValue({});
        mockDb.sequenceEnrollment.update.mockResolvedValue({});
        mockDb.sequenceStep.findFirst.mockResolvedValue(null);
        (CallerService.ensureQueueEntry as any).mockResolvedValue(undefined);
    });

    it("fails non-retryably when the lead has no phone number", async () => {
        const run = baseRun({
            step: { stepType: "CALL", body: "Follow up" },
            enrollment: { ...baseRun().enrollment, lead: { id: "lead-1", phone: null } },
        });
        mockDb.sequenceStepRun.findUnique.mockResolvedValue(run);

        const result = await SequenceService.executeRun({ runId: "run-1" });

        expect(result).toEqual({ runId: "run-1", status: "FAILED", errorCode: "MISSING_PHONE" });
        expect(CallerService.ensureQueueEntry).not.toHaveBeenCalled();
    });

    it("queues the lead for a human caller and marks the run awaiting manual review", async () => {
        const run = baseRun({ step: { stepType: "CALL", body: "Follow up" } });
        mockDb.sequenceStepRun.findUnique.mockResolvedValue(run);

        const result = await SequenceService.executeRun({ runId: "run-1" });

        expect(CallerService.ensureQueueEntry).toHaveBeenCalledWith("lead-1");
        expect(mockDb.sequenceStepRun.update).toHaveBeenCalledWith(
            expect.objectContaining({ where: { id: "run-1" }, data: expect.objectContaining({ status: "AWAITING_MANUAL_REVIEW" }) })
        );
        expect(result.status).toBe("AWAITING_MANUAL_REVIEW");
    });
});
