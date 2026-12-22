import { describe, expect, it, vi, beforeEach } from "vitest";

// A bounce is about the email address: email steps stop, the sequence's other steps still run.
const mockDb: any = vi.hoisted(() => ({
    campaignSequence: {},
    sequenceStep: { findFirst: vi.fn(), findUnique: vi.fn(), findMany: vi.fn() },
    sequenceEdge: { count: vi.fn(), findFirst: vi.fn() },
    sequenceStepRun: { findUnique: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
    sequenceEnrollment: { findUnique: vi.fn(), update: vi.fn() },
    suppressionEntry: { findUnique: vi.fn() },
    lead: { findUnique: vi.fn() },
    message: { findFirst: vi.fn() },
    whatsAppMessage: { findFirst: vi.fn() },
    team: { findUnique: vi.fn(), update: vi.fn() },
}));
const sendEmail = vi.hoisted(() => vi.fn());

vi.mock("@/modules/governance/messageApproval", () => ({ whatsAppApprovalRequired: vi.fn().mockResolvedValue(false), holdWhatsAppSend: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: mockDb }));
vi.mock("@/modules/lead-check/leadGate", () => ({ leadGate: async () => ({ go: true }) }));
vi.mock("@/modules/email-campaigner", () => ({ emailService: { sendEmail } }));
vi.mock("../googleMailboxService", () => ({ assertMailboxCanSend: vi.fn(), isSuppressed: vi.fn() }));
vi.mock("@/lib/crm/leadStageTransitions", () => ({ advanceLeadAfterEmailSent: vi.fn().mockResolvedValue({ leadStageChanged: false }) }));
vi.mock("@/services/WhatsAppService", () => ({ WhatsAppService: { sendMessage: vi.fn(), sendTemplate: vi.fn() } }));
vi.mock("@/modules/whatsapp/ConsentService", () => ({ ConsentService: { validateConsent: vi.fn().mockResolvedValue({ hasConsent: true }) } }));
vi.mock("@/modules/whatsapp/TemplateGuard", () => ({
    TemplateGuard: { validateMessage: vi.fn().mockResolvedValue({ isValid: true, requiresTemplate: false }), recordMessageSent: vi.fn() },
}));
vi.mock("@/modules/whatsapp/wabaCredentials", () => ({ getTeamWabaConfig: vi.fn().mockResolvedValue({ phoneNumberId: "pn-1", accessToken: "token-1" }) }));
vi.mock("@/modules/governance/lawfulBasis", () => ({
    checkSendGate: vi.fn().mockResolvedValue({ allowed: true }),
    NO_LAWFUL_BASIS_REASON: "No consent or proven public source",
}));

import { SequenceService } from "../sequenceService";
import { isSuppressed } from "../googleMailboxService";
import { WhatsAppService } from "@/services/WhatsAppService";

const run = (stepType: string, lead: Record<string, unknown> = {}) => ({
    id: "run-1",
    teamId: "team-1",
    leadId: "lead-1",
    enrollmentId: "enrollment-1",
    sequenceStepId: "step-1",
    campaignId: "campaign-1",
    step: { stepType, stepOrder: 1, subject: "Hello", body: "Hi there" },
    enrollment: {
        sequenceId: "seq-1",
        lead: { id: "lead-1", email: "lead@example.test", phone: "+15550001", whatsappConsent: true, status: "NEW", pipelineState: "COLD", ...lead },
        sequence: {},
        campaign: { ownerId: "user-1" },
    },
});
const exited = expect.objectContaining({ data: expect.objectContaining({ status: "EXITED" }) });

beforeEach(() => {
    vi.clearAllMocks();
    mockDb.sequenceEdge.count.mockResolvedValue(0);
    mockDb.sequenceStep.findFirst.mockResolvedValue(null);
    mockDb.sequenceStep.findMany.mockResolvedValue([{ stepType: "EMAIL" }, { stepType: "WHATSAPP" }]);
    mockDb.sequenceStepRun.findFirst.mockResolvedValue(null);
    mockDb.message.findFirst.mockResolvedValue(null);
    mockDb.whatsAppMessage.findFirst.mockResolvedValue(null);
    (isSuppressed as any).mockResolvedValue(false);
    (WhatsAppService.sendMessage as any).mockResolvedValue(true);
});

describe("a lead whose email bounced", () => {
    it.each([{ status: "STOPPED" }, { status: "BOUNCED" }, { pipelineState: "BOUNCED" }])("still gets WhatsApp steps (%o)", async (lead) => {
        mockDb.sequenceStepRun.findUnique.mockResolvedValue(run("WHATSAPP", lead));

        await SequenceService.executeRun({ runId: "run-1" });

        expect(WhatsAppService.sendMessage).toHaveBeenCalledTimes(1);
    });

    it.each([{ status: "STOPPED" }, { status: "BOUNCED" }])("has the email step skipped, not the sequence ended (%o)", async (lead) => {
        mockDb.sequenceStepRun.findUnique.mockResolvedValue(run("EMAIL", lead));

        const result = await SequenceService.executeRun({ runId: "run-1" });

        expect(result.status).toBe("SKIPPED_SUPPRESSED");
        expect(mockDb.sequenceStepRun.update).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({ errorCode: "EMAIL_BOUNCED" }),
        }));
        expect(mockDb.sequenceEnrollment.update).not.toHaveBeenCalledWith(exited);
        expect(sendEmail).not.toHaveBeenCalled();
    });

    it("ends an email-only sequence, since nothing in it can still reach the person", async () => {
        mockDb.sequenceStep.findMany.mockResolvedValue([{ stepType: "EMAIL" }, { stepType: "delay" }, { stepType: "condition" }, { stepType: "manual_review" }]);
        mockDb.sequenceStepRun.findUnique.mockResolvedValue(run("EMAIL", { status: "STOPPED" }));

        await SequenceService.executeRun({ runId: "run-1" });

        expect(mockDb.sequenceEnrollment.update).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({ status: "EXITED", exitReason: "bounced" }),
        }));
        expect(sendEmail).not.toHaveBeenCalled();
    });

    it.each(["call", "li_invite"])("carries on when a %s step can still reach the person", async (other) => {
        mockDb.sequenceStep.findMany.mockResolvedValue([{ stepType: "EMAIL" }, { stepType: other }]);
        mockDb.sequenceStepRun.findUnique.mockResolvedValue(run("EMAIL", { status: "STOPPED" }));

        await SequenceService.executeRun({ runId: "run-1" });

        expect(mockDb.sequenceEnrollment.update).not.toHaveBeenCalledWith(exited);
        expect(sendEmail).not.toHaveBeenCalled();
    });

    // A STOPPED lead's status never moves to REPLIED, so the reply itself has to end the sequence.
    it.each(["message", "whatsAppMessage"])("leaves the sequence once they have replied (%s)", async (table) => {
        mockDb[table].findFirst.mockResolvedValue({ id: "reply-1" });
        const since = new Date("2026-01-01T00:00:00Z");
        const stopped = run("WHATSAPP", { status: "STOPPED" });
        mockDb.sequenceStepRun.findUnique.mockResolvedValue({ ...stopped, enrollment: { ...stopped.enrollment, createdAt: since } });

        const result = await SequenceService.executeRun({ runId: "run-1" });

        expect(result).toMatchObject({ status: "SKIPPED_EXITED", reason: "replied" });
        expect(mockDb[table].findFirst).toHaveBeenCalledWith({
            where: { leadId: "lead-1", direction: "INBOUND", createdAt: { gte: since } },
            select: { id: true },
        });
        expect(WhatsAppService.sendMessage).not.toHaveBeenCalled();
    });

    // Resend's hard bounce leaves the lead's status alone and only adds a suppression entry.
    it("is treated the same when only the suppression list knows about the bounce", async () => {
        (isSuppressed as any).mockResolvedValue(true);
        mockDb.suppressionEntry.findUnique.mockResolvedValue({ reason: "BOUNCE" });
        mockDb.sequenceStepRun.findUnique.mockResolvedValue(run("EMAIL"));

        await SequenceService.executeRun({ runId: "run-1" });

        expect(mockDb.suppressionEntry.findUnique).toHaveBeenCalledWith({
            where: { teamId_email: { teamId: "team-1", email: "lead@example.test" } },
            select: { reason: true },
        });
        expect(mockDb.sequenceEnrollment.update).not.toHaveBeenCalledWith(exited);
        expect(sendEmail).not.toHaveBeenCalled();
    });

    it("still leaves the sequence when the suppression reason can't be read", async () => {
        (isSuppressed as any).mockResolvedValue(true);
        mockDb.suppressionEntry.findUnique.mockResolvedValue(null);
        mockDb.sequenceStepRun.findUnique.mockResolvedValue(run("EMAIL"));

        await SequenceService.executeRun({ runId: "run-1" });

        expect(mockDb.sequenceEnrollment.update).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({ status: "EXITED", exitReason: "suppressed" }),
        }));
        expect(sendEmail).not.toHaveBeenCalled();
    });

    it.each(["UNSUBSCRIBE", "SPAM_COMPLAINT"])("still leaves the sequence when the suppression is a %s", async (reason) => {
        (isSuppressed as any).mockResolvedValue(true);
        mockDb.suppressionEntry.findUnique.mockResolvedValue({ reason });
        mockDb.sequenceStepRun.findUnique.mockResolvedValue(run("EMAIL", { status: "STOPPED" }));

        await SequenceService.executeRun({ runId: "run-1" });

        expect(mockDb.sequenceEnrollment.update).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({ status: "EXITED", exitReason: "suppressed" }),
        }));
        expect(sendEmail).not.toHaveBeenCalled();
    });
});
