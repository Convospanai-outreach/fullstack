import { describe, expect, it, vi, beforeEach } from "vitest";

const mockDb: any = vi.hoisted(() => ({
    campaignSequence: {},
    sequenceStep: { findFirst: vi.fn(), findUnique: vi.fn() },
    sequenceEdge: { count: vi.fn().mockResolvedValue(0), findFirst: vi.fn() },
    sequenceStepRun: { findUnique: vi.fn(), update: vi.fn(), findFirst: vi.fn().mockResolvedValue(null) },
    sequenceEnrollment: { findUnique: vi.fn(), update: vi.fn() },
    lead: { findUnique: vi.fn() },
    email: { findFirst: vi.fn() },
}));

vi.mock("@/lib/db", () => ({ prisma: mockDb }));
vi.mock("@/modules/lead-check/leadGate", () => ({ leadGate: async () => ({ go: true }) }));
vi.mock("@/modules/email-campaigner", () => ({ emailService: { sendEmail: vi.fn() } }));
vi.mock("../googleMailboxService", () => ({
    assertMailboxCanSend: vi.fn(),
    isSuppressed: vi.fn(),
}));
vi.mock("@/lib/crm/leadStageTransitions", () => ({
    advanceLeadAfterEmailSent: vi.fn().mockResolvedValue({ leadStageChanged: true }),
}));

import { SequenceService } from "../sequenceService";
import { emailService } from "@/modules/email-campaigner";
import { assertMailboxCanSend, isSuppressed } from "../googleMailboxService";

function baseRun(overrides: any = {}) {
    return {
        id: "run-1",
        teamId: "team-1",
        leadId: "lead-1",
        enrollmentId: "enrollment-1",
        sequenceStepId: "step-1",
        campaignId: "campaign-1",
        mailboxId: "resend-mailbox-1",
        step: { stepType: "email", subject: "Hi", body: "Following up" },
        enrollment: {
            lead: { id: "lead-1", email: "lead@example.test", status: "NEW", pipelineState: "COLD" },
            sequence: {},
            campaign: { ownerId: "user-1" },
        },
        ...overrides,
    };
}

describe("SequenceService.executeRun - email step sends through the run's assigned mailbox", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockDb.sequenceStepRun.findFirst.mockResolvedValue(null);
        mockDb.sequenceStep.findFirst.mockResolvedValue(null);
        mockDb.sequenceStepRun.update.mockResolvedValue({});
        mockDb.sequenceEnrollment.update.mockResolvedValue({});
        mockDb.email.findFirst.mockResolvedValue({ id: "email-1" });
        (isSuppressed as any).mockResolvedValue(false);
        (assertMailboxCanSend as any).mockResolvedValue({ ok: true });
        (emailService.sendEmail as any).mockResolvedValue({ success: true, providerId: "resend-message-1", deliveryProvider: "RESEND" });
    });

    it("passes the sequence-assigned mailboxId through to emailService.sendEmail, so a Resend sender selected in the drip builder is actually used", async () => {
        mockDb.sequenceStepRun.findUnique.mockResolvedValue(baseRun());

        await SequenceService.executeRun({ runId: "run-1", teamId: "team-1" });

        expect(assertMailboxCanSend).toHaveBeenCalledWith("team-1", "resend-mailbox-1");
        expect(emailService.sendEmail).toHaveBeenCalledWith(
            "lead@example.test",
            "Hi",
            "Following up",
            expect.objectContaining({ mailboxId: "resend-mailbox-1" }),
        );
    });

    it("passes mailboxId as undefined when the sequence has no assigned sender (falls back to today's rotation)", async () => {
        mockDb.sequenceStepRun.findUnique.mockResolvedValue(baseRun({ mailboxId: null }));

        await SequenceService.executeRun({ runId: "run-1", teamId: "team-1" });

        expect(assertMailboxCanSend).not.toHaveBeenCalled();
        expect(emailService.sendEmail).toHaveBeenCalledWith(
            "lead@example.test",
            "Hi",
            "Following up",
            expect.objectContaining({ mailboxId: undefined }),
        );
    });

    it("passes a stable per-run idempotency key derived from the run id", async () => {
        mockDb.sequenceStepRun.findUnique.mockResolvedValue(baseRun());

        await SequenceService.executeRun({ runId: "run-1", teamId: "team-1" });

        expect(emailService.sendEmail).toHaveBeenCalledWith(
            "lead@example.test",
            "Hi",
            "Following up",
            expect.objectContaining({ idempotencyKey: "sequence_step_run_run-1_send" }),
        );
    });

    it("keeps retrying a transient send failure while under the attempt cap", async () => {
        (emailService.sendEmail as any).mockResolvedValue({ success: false, error: "RESEND_SEND_FAILED: temporary Resend error (rate_limit_exceeded), try again" });
        mockDb.sequenceStepRun.findUnique.mockResolvedValue(baseRun({ attemptCount: 5 }));

        const result = await SequenceService.executeRun({ runId: "run-1", teamId: "team-1" });

        expect(result.status).toBe("RETRY_SCHEDULED");
        expect(mockDb.sequenceStepRun.update).toHaveBeenCalledWith(
            expect.objectContaining({ data: expect.objectContaining({ status: "RETRY_SCHEDULED" }) }),
        );
    });

    it("waits 30 minutes without using up an attempt while the team has no postal address", async () => {
        (emailService.sendEmail as any).mockResolvedValue({ success: false, error: "POSTAL_ADDRESS_NOT_SET" });
        mockDb.sequenceStepRun.findUnique.mockResolvedValue(baseRun({ attemptCount: 20 }));

        const result = await SequenceService.executeRun({ runId: "run-1", teamId: "team-1" });

        expect(result).toMatchObject({ status: "RETRY_SCHEDULED", reason: "POSTAL_ADDRESS_NOT_SET" });
        expect(mockDb.sequenceStepRun.update).toHaveBeenCalledWith(
            expect.objectContaining({ data: expect.objectContaining({ status: "RETRY_SCHEDULED", attemptCount: { decrement: 1 } }) }),
        );
    });

    it("stops retrying a transient send failure once attempts exhaust Resend's 24h idempotency window", async () => {
        (emailService.sendEmail as any).mockResolvedValue({ success: false, error: "RESEND_SEND_FAILED: temporary Resend error (rate_limit_exceeded), try again" });
        mockDb.sequenceStepRun.findUnique.mockResolvedValue(baseRun({ attemptCount: 20 }));

        const result = await SequenceService.executeRun({ runId: "run-1", teamId: "team-1" });

        expect(result.status).toBe("FAILED");
        expect(mockDb.sequenceStepRun.update).toHaveBeenCalledWith(
            expect.objectContaining({ data: expect.objectContaining({ status: "FAILED", errorCode: "EMAIL_RETRY_LIMIT_EXCEEDED" }) }),
        );
    });

    describe("an email Resend did not confirm", () => {
        const now = new Date("2026-12-22T10:00:00Z");
        const hoursAgo = (hours: number) => new Date(now.getTime() - hours * 3_600_000);
        const execute = () => SequenceService.executeRun({ runId: "run-1", teamId: "team-1", now });
        const saved = () => mockDb.sequenceStepRun.update.mock.calls.at(-1)[0].data;

        it("is retried from the mailbox that may have sent it, not from the next one in the rotation", async () => {
            (emailService.sendEmail as any).mockResolvedValue({ success: false, error: "temporary, try again", unconfirmedMailboxId: "resend-mailbox-9" });
            mockDb.sequenceStepRun.findUnique.mockResolvedValue(baseRun({ mailboxId: null, attemptCount: 1 }));

            expect((await execute()).status).toBe("RETRY_SCHEDULED");
            expect(saved()).toMatchObject({ mailboxId: "resend-mailbox-9", failedAt: now });
        });

        it("goes out through Resend only, with the same tracking id, and keeps the time of the first try", async () => {
            (emailService.sendEmail as any).mockResolvedValue({ success: false, error: "temporary, try again", unconfirmedMailboxId: "resend-mailbox-1" });
            mockDb.sequenceStepRun.findUnique.mockResolvedValue(baseRun({ attemptCount: 2, failedAt: hoursAgo(3) }));

            await execute();

            expect(emailService.sendEmail).toHaveBeenCalledWith("lead@example.test", "Hi", "Following up",
                expect.objectContaining({ resendOnly: true, trackingId: "run-1", mailboxId: "resend-mailbox-1" }));
            expect(saved()).toMatchObject({ status: "RETRY_SCHEDULED", failedAt: hoursAgo(3) });
        });

        it.each([
            ["Resend may have forgotten its key", { failedAt: hoursAgo(21) }],
            ["the mailbox that tried is gone", { failedAt: hoursAgo(1), mailboxId: null }],
        ])("is not sent again once %s", async (_name, run) => {
            mockDb.sequenceStepRun.findUnique.mockResolvedValue(baseRun(run));

            expect(await execute()).toMatchObject({ status: "FAILED", errorCode: "EMAIL_UNCONFIRMED" });
            expect(emailService.sendEmail).not.toHaveBeenCalled();
        });

        it("does not limit the first try to Resend", async () => {
            mockDb.sequenceStepRun.findUnique.mockResolvedValue(baseRun({ failedAt: null }));
            await execute();
            expect(emailService.sendEmail).toHaveBeenCalledWith(expect.any(String), expect.any(String), expect.any(String), expect.objectContaining({ resendOnly: false }));
        });
    });
});
