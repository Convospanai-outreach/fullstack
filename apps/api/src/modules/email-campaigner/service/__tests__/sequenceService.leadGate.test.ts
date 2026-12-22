import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockDb, leadGate } = vi.hoisted(() => ({
    mockDb: {
        campaignSequence: {},
        sequenceStep: { findFirst: vi.fn() },
        sequenceEdge: { count: vi.fn(), findFirst: vi.fn() },
        sequenceStepRun: { findUnique: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
        sequenceEnrollment: { update: vi.fn() },
        team: { findUnique: vi.fn() },
    } as any,
    leadGate: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma: mockDb }));
vi.mock("@/modules/lead-check/leadGate", () => ({ leadGate, LEAD_CHECK_HOLD: "LEAD_CHECK" }));
vi.mock("@/modules/email-campaigner", () => ({ emailService: { sendEmail: vi.fn() } }));
vi.mock("../googleMailboxService", () => ({ assertMailboxCanSend: vi.fn(), isSuppressed: vi.fn() }));
vi.mock("@/lib/crm/leadStageTransitions", () => ({ advanceLeadAfterEmailSent: vi.fn() }));
vi.mock("@/services/WhatsAppService", () => ({ WhatsAppService: { sendMessage: vi.fn() } }));
vi.mock("@/modules/whatsapp/ConsentService", () => ({ ConsentService: { validateConsent: vi.fn() } }));
vi.mock("@/modules/whatsapp/TemplateGuard", () => ({ TemplateGuard: { validateMessage: vi.fn(), recordMessageSent: vi.fn() } }));
vi.mock("@/modules/whatsapp/wabaCredentials", () => ({ getTeamWabaConfig: vi.fn() }));
vi.mock("@/modules/analytics/service/PipelineService", () => ({ PipelineService: { createTask: vi.fn() } }));
vi.mock("@/modules/caller/CallerService", () => ({ CallerService: { ensureQueueEntry: vi.fn() } }));

import { SequenceService } from "../sequenceService";

const now = new Date("2026-12-22T10:00:00Z");
const tomorrow = new Date("2026-12-23T10:00:00Z");
const lead = { id: "lead-1", status: "NEW", pipelineState: "COLD" };
const start = (stepType: string, over: Record<string, unknown> = {}) => {
    mockDb.sequenceStepRun.findUnique.mockResolvedValue({
        id: "run-1", teamId: "team-1", leadId: "lead-1", enrollmentId: "enrollment-1", step: { stepType }, errorCode: null, errorMessage: null,
        enrollment: { lead, sequence: {}, campaign: { ownerId: "user-1" } }, ...over,
    });
    return SequenceService.executeRun({ runId: "run-1", now });
};
const held = { where: { id: "run-1" }, data: { status: "SCHEDULED", scheduledAt: tomorrow, startedAt: null, attemptCount: { decrement: 1 }, errorCode: "LEAD_CHECK", errorMessage: null } };

beforeEach(() => {
    vi.resetAllMocks();
    leadGate.mockResolvedValue({ go: false, reason: "LEAD_CHECK_HELD", retryAt: tomorrow });
});

describe("SequenceService.executeRun with the lead gate", () => {
    it.each(["EMAIL", "whatsapp", "CALL", "LI-INVITE", "li_chat", "chat_message", "li_visit"])("puts a %s step back until the lead is Pass, without using up an attempt", async (stepType) => {
        await expect(start(stepType)).resolves.toEqual({ runId: "run-1", status: "SCHEDULED", reason: "lead_check", retryAt: tomorrow });
        expect(leadGate).toHaveBeenCalledExactlyOnceWith({ leadId: "lead-1" });
        expect(mockDb.sequenceStepRun.update).toHaveBeenCalledExactlyOnceWith(held);
        expect(mockDb.sequenceEnrollment.update).not.toHaveBeenCalled();
    });

    it.each(["delay", "condition", "manual_review"])("does not hold a %s step, which contacts nobody", async (stepType) => {
        await start(stepType);
        expect(leadGate).not.toHaveBeenCalled();
    });

    it("runs the step once the gate lets the lead go", async () => {
        leadGate.mockResolvedValue({ go: true });
        // No phone number is the first thing the call step looks at.
        await expect(start("call")).resolves.toMatchObject({ errorCode: "MISSING_PHONE" });
    });

    it.each([
        { errorCode: "SAFETY_APPROVED" }, { errorCode: "TOKENS_APPROVED" },
        { errorCode: "EMAIL_RETRYABLE", errorMessage: "[safety-approved] rate limit" }, { errorCode: "EMAIL_RETRYABLE", errorMessage: "[tokens-approved] rate limit" },
    ])("never holds an email a person approved: %o", async (approval) => {
        await expect(start("email", approval)).resolves.toMatchObject({ errorCode: "MISSING_EMAIL" });
        expect(leadGate).not.toHaveBeenCalled();
    });

    it("never holds an email Resend may have sent already: its retry must come while Resend still knows it", async () => {
        await expect(start("email", { errorCode: "EMAIL_RETRYABLE", failedAt: now, mailboxId: "mailbox-1" })).resolves.toMatchObject({ errorCode: "MISSING_EMAIL" });
        expect(leadGate).not.toHaveBeenCalled();
    });

    it("ends the sequence of a lead that opted out instead of holding it", async () => {
        const optedOut = { ...lead, status: "UNSUBSCRIBED" };
        await expect(start("email", { enrollment: { lead: optedOut, sequence: {} } })).resolves.toMatchObject({ status: "SKIPPED_EXITED" });
        expect(leadGate).not.toHaveBeenCalled();
    });

    it("sends nothing and tries again later when the gate cannot tell, because nothing else takes back a running step", async () => {
        leadGate.mockRejectedValue(new Error("connection lost"));
        const retryAt = new Date("2026-12-22T10:10:00Z");
        await expect(start("email")).resolves.toEqual({ runId: "run-1", status: "SCHEDULED", reason: "lead_check", retryAt });
        expect(mockDb.sequenceStepRun.update).toHaveBeenCalledExactlyOnceWith({ ...held, data: { ...held.data, scheduledAt: retryAt } });
    });
});
