import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma, mockVerifySvixSignature, mockDecryptCredential, mockAdvanceLeadAfterEmailOpened, mockAdvanceLeadAfterEmailClicked, mockAdvanceLeadAfterReply, mockResendReceivingGet, mockScoreAndPersist } = vi.hoisted(() => ({
    mockPrisma: {
        email: { findFirst: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
        connectedMailbox: { findUnique: vi.fn() },
        emailEvent: { create: vi.fn(), findUnique: vi.fn(), findFirst: vi.fn() },
        message: { create: vi.fn() },
        suppressionEntry: { upsert: vi.fn() },
        lead: { update: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
        campaignSequence: {}, sequenceStep: {},
        sequenceEnrollment: { updateMany: vi.fn(async () => ({ count: 0 })) },
        sequenceStepRun: { updateMany: vi.fn(async () => ({ count: 0 })) },
        task: { updateMany: vi.fn(async () => ({ count: 0 })) },
        // Runs the callback against the same mocks, so a rejection inside it propagates.
        $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn(mockPrisma)),
    },
    mockVerifySvixSignature: vi.fn(),
    mockDecryptCredential: vi.fn(),
    mockAdvanceLeadAfterEmailOpened: vi.fn(),
    mockAdvanceLeadAfterEmailClicked: vi.fn(),
    mockAdvanceLeadAfterReply: vi.fn(),
    mockResendReceivingGet: vi.fn(),
    mockScoreAndPersist: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
const reputationCheck = vi.hoisted(() => vi.fn());
vi.mock("@/modules/overseer/mailboxReputation", () => ({ requestMailboxReputationCheck: reputationCheck }));
vi.mock("@/lib/webhooks/verifySvixSignature", () => ({ verifySvixSignature: mockVerifySvixSignature }));
vi.mock("@/lib/security/credentialVault", () => ({ decryptCredential: mockDecryptCredential }));
vi.mock("@/lib/crm/leadStageTransitions", () => ({
    advanceLeadAfterEmailOpened: mockAdvanceLeadAfterEmailOpened,
    advanceLeadAfterEmailClicked: mockAdvanceLeadAfterEmailClicked,
    advanceLeadAfterReply: mockAdvanceLeadAfterReply,
}));
vi.mock("@/modules/scoring/service/LeadScoringService", () => ({
    leadScoringService: { scoreAndPersist: mockScoreAndPersist },
}));
vi.mock("@/modules/inbox/replySubsequenceService", () => ({ pauseReplySubsequence: vi.fn().mockResolvedValue(undefined), onLeadHumanAction: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/modules/inbox/inboundReplyNotifier", () => ({ onInboundReply: vi.fn() }));
vi.mock("resend", () => ({
    Resend: vi.fn(function Resend() {
        return { emails: { receiving: { get: mockResendReceivingGet } } };
    }),
}));

import { POST } from "./route";
import { onInboundReply } from "@/modules/inbox/inboundReplyNotifier";

function request(body: unknown) {
    return new Request("http://localhost/webhooks/resend", {
        method: "POST",
        body: JSON.stringify(body),
        headers: { "svix-id": "msg-1", "svix-timestamp": "1", "svix-signature": "v1,sig" },
    }) as any;
}

describe("POST /webhooks/resend - email.opened idempotency", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockPrisma.email.findFirst.mockResolvedValue({
            id: "email-1",
            leadId: "lead-1",
            campaignId: "campaign-1",
            mailboxId: "mailbox-1",
            openedAt: null,
            clickedAt: null,
            repliedAt: null,
        });
        mockPrisma.connectedMailbox.findUnique.mockResolvedValue({
            id: "mailbox-1",
            teamId: "team-1",
            encryptedRefreshToken: "encrypted",
        });
        mockDecryptCredential.mockResolvedValue("webhook-secret");
        mockVerifySvixSignature.mockReturnValue(true);
        mockPrisma.lead.findMany.mockResolvedValue([]);
        mockPrisma.emailEvent.create.mockResolvedValue({});
        mockAdvanceLeadAfterEmailOpened.mockResolvedValue(undefined);
        mockAdvanceLeadAfterEmailClicked.mockResolvedValue(undefined);
        mockScoreAndPersist.mockResolvedValue(undefined);
    });

    it.each([["email.delivered", "DELIVERED"], ["email.delivery_delayed", "DELIVERY_DELAYED"], ["email.failed", "DELIVERY_FAILED"]])(
        "records signed %s events against the outbound email", async (type, storedType) => {
            mockPrisma.emailEvent.create.mockResolvedValue({ id: "event" });
            const response = await POST(request({ type, data: { email_id: "provider-1" } }));
            expect(response.status).toBe(200);
            expect(mockPrisma.emailEvent.create).toHaveBeenCalledWith({ data: expect.objectContaining({
                teamId: "team-1", emailId: "email-1", provider: "RESEND", type: storedType, providerMessageId: "provider-1",
            }) });
        },
    );

    it("claims the open and advances the lead on first delivery", async () => {
        mockPrisma.email.updateMany.mockResolvedValue({ count: 1 });

        const res = await POST(request({ type: "email.opened", data: { email_id: "provider-1" } }));

        expect(res.status).toBe(200);
        expect(mockPrisma.email.updateMany).toHaveBeenCalledWith({
            where: { id: "email-1", openedAt: null },
            data: { openedAt: expect.any(Date) },
        });
        expect(mockAdvanceLeadAfterEmailOpened).toHaveBeenCalledTimes(1);
    });

    it("does not re-advance the lead on a redelivered event for an already-opened email", async () => {
        // Simulates a webhook retry: the atomic claim matches zero rows because another
        // delivery already flipped openedAt.
        mockPrisma.email.updateMany.mockResolvedValue({ count: 0 });

        const res = await POST(request({ type: "email.opened", data: { email_id: "provider-1" } }));

        expect(res.status).toBe(200);
        expect(mockAdvanceLeadAfterEmailOpened).not.toHaveBeenCalled();
    });

    it("writes exactly one EmailEvent row when the claim succeeds", async () => {
        mockPrisma.email.updateMany.mockResolvedValue({ count: 1 });

        await POST(request({ type: "email.opened", data: { email_id: "provider-1" } }));

        expect(mockPrisma.emailEvent.create).toHaveBeenCalledTimes(1);
    });

    it("does not write a duplicate EmailEvent row on a redelivery that loses the claim", async () => {
        // A redelivered event must not double-count analytics even though the lead-stage
        // advance is already guarded - this is the regression this test protects against.
        mockPrisma.email.updateMany.mockResolvedValue({ count: 0 });

        await POST(request({ type: "email.opened", data: { email_id: "provider-1" } }));

        expect(mockPrisma.emailEvent.create).not.toHaveBeenCalled();
    });
});

describe("POST /webhooks/resend - email.clicked re-scores the lead", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockPrisma.email.findFirst.mockResolvedValue({
            id: "email-1",
            leadId: "lead-1",
            campaignId: "campaign-1",
            mailboxId: "mailbox-1",
            openedAt: null,
            clickedAt: null,
            repliedAt: null,
        });
        mockPrisma.connectedMailbox.findUnique.mockResolvedValue({
            id: "mailbox-1",
            teamId: "team-1",
            encryptedRefreshToken: "encrypted",
        });
        mockDecryptCredential.mockResolvedValue("webhook-secret");
        mockVerifySvixSignature.mockReturnValue(true);
        mockPrisma.emailEvent.create.mockResolvedValue({});
        mockAdvanceLeadAfterEmailClicked.mockResolvedValue(undefined);
        mockScoreAndPersist.mockResolvedValue(undefined);
    });

    it("re-scores the lead when the click claim succeeds", async () => {
        mockPrisma.email.updateMany.mockResolvedValue({ count: 1 });

        await POST(request({ type: "email.clicked", data: { email_id: "provider-1" } }));

        expect(mockScoreAndPersist).toHaveBeenCalledWith("lead-1");
    });

    it("does not re-score on a redelivered click that loses the claim", async () => {
        mockPrisma.email.updateMany.mockResolvedValue({ count: 0 });

        await POST(request({ type: "email.clicked", data: { email_id: "provider-1" } }));

        expect(mockScoreAndPersist).not.toHaveBeenCalled();
    });

    it("records when the click happened, not when the webhook arrived", async () => {
        mockPrisma.email.updateMany.mockResolvedValue({ count: 1 });
        const at = new Date("2026-12-22T09:00:03.000Z");

        await POST(request({ type: "email.clicked", created_at: "2026-12-22T09:05:00.000Z", data: { email_id: "provider-1", click: { timestamp: at.toISOString() } } }));

        expect(mockPrisma.email.updateMany).toHaveBeenCalledWith({ where: { id: "email-1", clickedAt: null }, data: { clickedAt: at } });
        expect(mockPrisma.emailEvent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ type: "CLICKED", createdAt: at }) });
    });

    describe("after a click that came 3 seconds after sending", () => {
        const sentAt = new Date("2026-12-22T09:00:00.000Z");
        const scannedAt = new Date("2026-12-22T09:00:03.000Z");
        const click = (at: string) => POST(request({ type: "email.clicked", data: { email_id: "provider-1", click: { timestamp: at } } }));

        beforeEach(() => {
            // Written as a draft an hour before it was sent.
            mockPrisma.email.findFirst.mockResolvedValue({ id: "email-1", leadId: "lead-1", campaignId: "campaign-1", mailboxId: "mailbox-1", createdAt: new Date("2026-12-22T08:00:00.000Z"), clickedAt: scannedAt });
            mockPrisma.emailEvent.findFirst.mockResolvedValue({ createdAt: sentAt });
            mockPrisma.email.updateMany.mockImplementation(async ({ where }: any) => ({ count: where.clickedAt ? 1 : 0 }));
        });

        it("keeps a person's later click and re-scores the lead", async () => {
            await click("2026-12-22T09:30:00.000Z");

            expect(mockPrisma.email.updateMany).toHaveBeenLastCalledWith({ where: { id: "email-1", clickedAt: scannedAt }, data: { clickedAt: new Date("2026-12-22T09:30:00.000Z") } });
            expect(mockScoreAndPersist).toHaveBeenCalledWith("lead-1");
        });

        it("ignores the same click delivered again", async () => {
            await click(scannedAt.toISOString());

            expect(mockPrisma.email.updateMany).toHaveBeenCalledOnce();
            expect(mockScoreAndPersist).not.toHaveBeenCalled();
        });
    });

    it("does not fail the webhook when scoring throws", async () => {
        mockPrisma.email.updateMany.mockResolvedValue({ count: 1 });
        mockScoreAndPersist.mockRejectedValue(new Error("scoring exploded"));

        const res = await POST(request({ type: "email.clicked", data: { email_id: "provider-1" } }));

        expect(res.status).toBe(200);
    });
});

describe("POST /webhooks/resend - email.received creates a real Message row", () => {
    const receivedEvent = {
        type: "email.received",
        data: {
            email_id: "resend-inbound-1",
            to: ["reply+track-1@reply.example.com"],
            from: "lead@example.com",
            subject: "Re: Following up",
        },
    };

    beforeEach(() => {
        vi.clearAllMocks();
        mockPrisma.email.findFirst.mockResolvedValue({
            id: "email-1",
            leadId: "lead-1",
            campaignId: "campaign-1",
            mailboxId: "mailbox-1",
            openedAt: null,
            clickedAt: null,
            repliedAt: null,
        });
        mockPrisma.connectedMailbox.findUnique.mockResolvedValue({
            id: "mailbox-1",
            teamId: "team-1",
            encryptedAccessToken: "encrypted-api-key",
            encryptedRefreshToken: "encrypted-webhook-secret",
        });
        mockDecryptCredential.mockImplementation(async (secret: string) =>
            secret === "encrypted-webhook-secret" ? "webhook-secret" : secret === "encrypted-api-key" ? "resend-api-key" : undefined
        );
        mockVerifySvixSignature.mockReturnValue(true);
        mockPrisma.email.updateMany.mockResolvedValue({ count: 1 });
        mockPrisma.emailEvent.create.mockResolvedValue({ id: "event-1" });
        mockPrisma.message.create.mockResolvedValue({});
        mockAdvanceLeadAfterReply.mockResolvedValue(undefined);
        mockScoreAndPersist.mockResolvedValue(undefined);
        mockResendReceivingGet.mockResolvedValue({
            data: { text: "Sounds good, let's talk next week.", html: "<p>Sounds good, let's talk next week.</p>", from: "Lead <lead@example.com>" },
            error: null,
        });
    });

    it("creates a Message row with the real fetched reply body, linked to the EmailEvent", async () => {
        const res = await POST(request(receivedEvent));

        expect(res.status).toBe(200);
        expect(mockResendReceivingGet).toHaveBeenCalledWith("resend-inbound-1");
        expect(mockPrisma.message.create).toHaveBeenCalledWith({
            data: {
                leadId: "lead-1",
                content: "Sounds good, let's talk next week.",
                direction: "INBOUND",
                platform: "EMAIL",
                sender: "Lead <lead@example.com>",
                status: "received",
                isRead: false,
                emailEventId: "event-1",
            },
        });
        expect(mockAdvanceLeadAfterReply).toHaveBeenCalledTimes(1);
        expect(mockScoreAndPersist).toHaveBeenCalledWith("lead-1");
    });

    it("falls back to stripped HTML when no plain-text body is returned", async () => {
        mockResendReceivingGet.mockResolvedValue({
            data: { text: null, html: "<p>Hi <b>there</b></p>", from: "lead@example.com" },
            error: null,
        });

        await POST(request(receivedEvent));

        expect(mockPrisma.message.create).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({ content: "Hi there" }),
        }));
    });

    // Our own footer says "unsubscribe": quoted back, it must not reach the classifier as the sender's words.
    it.each([
        ["plain text", { text: ["Send times.", "", "On Fri, Sales wrote:", "> Unsubscribe here"].join("\n"), html: null }],
        ["HTML only", { text: null, html: '<p>Send times.</p><div class="gmail_quote">On Fri Sales wrote:<blockquote>Unsubscribe here</blockquote></div>' }],
    ])("stores only what the sender wrote, not the quoted thread (%s)", async (_name, body) => {
        mockResendReceivingGet.mockResolvedValue({ data: { ...body, from: "lead@example.com" }, error: null });

        await POST(request(receivedEvent));

        expect(mockPrisma.message.create).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({ content: "Send times." }),
        }));
    });

    it("falls back to the subject when the whole HTML reply sits below the quote marker", async () => {
        mockResendReceivingGet.mockResolvedValue({ data: { text: null, html: "<blockquote>Old</blockquote><p>Send times.</p>", from: "lead@example.com" }, error: null });

        await POST(request(receivedEvent));

        expect(mockPrisma.message.create).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({ content: "Re: Following up" }),
        }));
    });

    it("falls back to the subject when the plain text reply is nothing but quoted lines", async () => {
        mockResendReceivingGet.mockResolvedValue({ data: { text: "On Fri, Sales wrote:\n> Unsubscribe here", html: null, from: "lead@example.com" }, error: null });

        await POST(request(receivedEvent));

        expect(mockPrisma.message.create).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({ content: "Re: Following up" }),
        }));
    });

    it("marks the sent email as replied, like the Gmail and IMAP paths", async () => {
        await POST(request(receivedEvent));

        expect(mockPrisma.email.updateMany).toHaveBeenCalledWith({
            where: { id: expect.any(String), repliedAt: null },
            data: { repliedAt: expect.any(Date), status: "replied" },
        });
    });

    it("leaves the reply unwritten when retrieval fails and saves its body on redelivery", async () => {
        mockResendReceivingGet.mockResolvedValueOnce({ data: null, error: { message: "not found" } });

        const first = await POST(request(receivedEvent));
        expect(first.status).toBe(500);
        expect(mockPrisma.emailEvent.create).not.toHaveBeenCalled();
        expect(mockPrisma.message.create).not.toHaveBeenCalled();
        expect(mockAdvanceLeadAfterReply).not.toHaveBeenCalled();
        expect(onInboundReply).not.toHaveBeenCalled();

        const retry = await POST(request(receivedEvent));
        expect(retry.status).toBe(200);
        expect(mockPrisma.emailEvent.create).toHaveBeenCalledTimes(1);
        expect(mockPrisma.message.create).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({ content: "Sounds good, let's talk next week." }),
        }));
        expect(onInboundReply).toHaveBeenCalledWith(expect.anything(), { classify: true });
    });

    it("records a successfully retrieved empty reply without queueing classification", async () => {
        mockResendReceivingGet.mockResolvedValueOnce({ data: { text: null, html: null, from: "lead@example.com" }, error: null });
        const res = await POST(request(receivedEvent));

        expect(res.status).toBe(200);
        expect(mockPrisma.message.create).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({ content: "" }),
        }));
        expect(onInboundReply).toHaveBeenCalledWith(expect.anything(), { classify: false });
    });

    it("acknowledges a previously saved reply without contacting Resend again", async () => {
        mockPrisma.emailEvent.findUnique.mockResolvedValueOnce({ id: "event-1" });
        const res = await POST(request(receivedEvent));

        expect(res.status).toBe(200);
        expect(await res.json()).toMatchObject({ duplicate: true });
        expect(mockResendReceivingGet).not.toHaveBeenCalled();
        expect(onInboundReply).not.toHaveBeenCalled();
    });

    it("records a second reply to the same sent email as its own Message", async () => {
        // repliedAt is already set by the first reply; the second must still reach the Inbox.
        mockPrisma.email.updateMany.mockResolvedValue({ count: 0 });

        const res = await POST(request({ ...receivedEvent, data: { ...receivedEvent.data, email_id: "resend-inbound-2" } }));

        expect(res.status).toBe(200);
        expect(mockPrisma.emailEvent.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ type: "REPLY_RECEIVED", providerMessageId: "resend-inbound-2" }),
        });
        expect(mockPrisma.message.create).toHaveBeenCalledTimes(1);
    });

    it("skips a redelivered reply without touching the lead or the Inbox", async () => {
        mockPrisma.emailEvent.create.mockRejectedValue(Object.assign(new Error("Unique constraint failed"), { code: "P2002" }));

        const res = await POST(request(receivedEvent));

        expect(res.status).toBe(200);
        expect(await res.json()).toMatchObject({ duplicate: true });
        expect(mockAdvanceLeadAfterReply).not.toHaveBeenCalled();
        expect(mockPrisma.message.create).not.toHaveBeenCalled();
        expect(mockScoreAndPersist).not.toHaveBeenCalled();
    });

    it("answers 500 when the Message insert fails, so Resend redelivers", async () => {
        mockPrisma.message.create.mockRejectedValue(new Error("connection reset"));

        const res = await POST(request(receivedEvent));

        expect(res.status).toBe(500);
        expect(await res.json()).toEqual({ error: "Could not process the webhook event" });
        expect(mockScoreAndPersist).not.toHaveBeenCalled();
    });

    it("skips an email.received event that has no email id", async () => {
        const res = await POST(request({ ...receivedEvent, data: { ...receivedEvent.data, email_id: undefined } }));

        expect(res.status).toBe(200);
        expect(mockPrisma.message.create).not.toHaveBeenCalled();
    });
});

describe("POST /webhooks/resend - failed side effects are retried, not lost", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockPrisma.email.findFirst.mockResolvedValue({
            id: "email-1",
            leadId: "lead-1",
            campaignId: "campaign-1",
            mailboxId: "mailbox-1",
            openedAt: null,
            clickedAt: null,
            repliedAt: null,
        });
        mockPrisma.connectedMailbox.findUnique.mockResolvedValue({ id: "mailbox-1", teamId: "team-1", encryptedRefreshToken: "encrypted" });
        mockDecryptCredential.mockResolvedValue("webhook-secret");
        mockVerifySvixSignature.mockReturnValue(true);
        mockPrisma.email.updateMany.mockResolvedValue({ count: 1 });
        mockPrisma.email.update.mockResolvedValue({});
        mockPrisma.emailEvent.create.mockResolvedValue({});
        mockPrisma.suppressionEntry.upsert.mockResolvedValue({});
        mockPrisma.lead.update.mockResolvedValue({});
    });

    it("answers 500 when the open's lead-stage advance fails, inside the claim's transaction", async () => {
        mockAdvanceLeadAfterEmailOpened.mockRejectedValue(new Error("deadlock"));

        const res = await POST(request({ type: "email.opened", data: { email_id: "provider-1" } }));

        expect(res.status).toBe(500);
        expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
        expect(mockPrisma.emailEvent.create).not.toHaveBeenCalled();
    });

    it("answers 500 when the click's EmailEvent insert fails", async () => {
        mockAdvanceLeadAfterEmailClicked.mockResolvedValue(undefined);
        mockPrisma.emailEvent.create.mockRejectedValue(new Error("connection reset"));

        const res = await POST(request({ type: "email.clicked", data: { email_id: "provider-1" } }));

        expect(res.status).toBe(500);
        expect(mockScoreAndPersist).not.toHaveBeenCalled();
    });

    it("treats a duplicate bounce event as already recorded", async () => {
        mockPrisma.emailEvent.create.mockRejectedValue(Object.assign(new Error("Unique constraint failed"), { code: "P2002" }));

        const res = await POST(request({ type: "email.bounced", data: { email_id: "provider-1" } }));

        expect(res.status).toBe(200);
    });

    it("marks the address INVALID and suppresses it after a permanent bounce", async () => {
        const res = await POST(request({ type: "email.bounced", data: { email_id: "provider-1", to: ["Lead@Example.com"], bounce: { type: "Permanent" } } }));

        expect(res.status).toBe(200);
        expect(reputationCheck).toHaveBeenCalledOnce();
        expect(mockPrisma.suppressionEntry.upsert).toHaveBeenCalledWith(expect.objectContaining({
            create: expect.objectContaining({ email: "lead@example.com", reason: "BOUNCE", source: "RESEND_WEBHOOK" }),
            update: {},
        }));
        expect(mockPrisma.lead.update).toHaveBeenCalledWith({
            where: { id: expect.anything() },
            data: { emailStatus: "INVALID", emailStatusSource: "BOUNCE", emailStatusCheckedAt: expect.any(Date) },
        });
    });

    it("leaves the address alone after a temporary bounce", async () => {
        await POST(request({ type: "email.bounced", data: { email_id: "provider-1", to: ["lead@example.com"], bounce: { type: "Transient" } } }));
        await POST(request({ type: "email.bounced", data: { email_id: "provider-1" } }));

        expect(mockPrisma.suppressionEntry.upsert).not.toHaveBeenCalled();
        expect(mockPrisma.lead.update).not.toHaveBeenCalled();
    });

    it("stops the lead's sequences on a spam complaint", async () => {
        const { SequenceService } = await import("@/modules/email-campaigner/service/sequenceService");
        const stop = vi.spyOn(SequenceService, "stopEnrollmentsForLead").mockResolvedValue({ stopped: 1 });

        await POST(request({ type: "email.complained", data: { email_id: "provider-1", to: ["Lead@Example.com"] } }));

        expect(stop).toHaveBeenCalledWith("team-1", expect.any(String), "EXIT_SUPPRESSED");
        stop.mockRestore();
    });

    it("stops the team's other records of the same address too", async () => {
        const { SequenceService } = await import("@/modules/email-campaigner/service/sequenceService");
        const stop = vi.spyOn(SequenceService, "stopEnrollmentsForLead").mockResolvedValue({ stopped: 1 });
        mockPrisma.lead.findMany.mockResolvedValueOnce([{ id: "lead-2" }]);

        await POST(request({ type: "email.complained", data: { email_id: "provider-1", to: ["Lead@Example.com"] } }));

        expect(mockPrisma.lead.findMany.mock.calls[0]![0].where.teamId).toBe("team-1");
        expect(mockPrisma.lead.updateMany).toHaveBeenCalledWith({ where: { teamId: "team-1", id: { in: ["lead-2"] } }, data: { status: "OPT_OUT" } });
        expect(stop.mock.calls.map((call) => call[1])).toEqual(["lead-1", "lead-2"]);
        stop.mockRestore();
    });

    it("answers 500 when the sequences can't be stopped, so the complaint is delivered again", async () => {
        const { SequenceService } = await import("@/modules/email-campaigner/service/sequenceService");
        const stop = vi.spyOn(SequenceService, "stopEnrollmentsForLead").mockRejectedValue(new Error("connection reset"));

        const response = await POST(request({ type: "email.complained", data: { email_id: "provider-1", to: ["Lead@Example.com"] } }));

        expect(response.status).toBe(500);
        stop.mockRestore();
    });

    it("answers 500 when the complaint's opt-out update fails, but not when the lead is gone", async () => {
        const complaint = { type: "email.complained", data: { email_id: "provider-1", to: ["Lead@Example.com"] } };

        mockPrisma.lead.update.mockRejectedValueOnce(new Error("connection reset"));
        expect((await POST(request(complaint))).status).toBe(500);

        mockPrisma.lead.update.mockRejectedValueOnce(Object.assign(new Error("Record not found"), { code: "P2025" }));
        expect((await POST(request(complaint))).status).toBe(200);
        expect(reputationCheck).toHaveBeenCalledOnce();
        expect(mockPrisma.emailEvent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ type: "COMPLAINED" }) });
    });
});

describe("POST /webhooks/resend - a bounce for a deleted lead's email", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockPrisma.email.findFirst.mockResolvedValue({ id: "email-1", leadId: null, campaignId: "campaign-1", mailboxId: "mailbox-1", trackingId: null });
        mockPrisma.connectedMailbox.findUnique.mockResolvedValue({ id: "mailbox-1", teamId: "team-1", encryptedRefreshToken: "encrypted" });
        mockDecryptCredential.mockResolvedValue("webhook-secret");
        mockVerifySvixSignature.mockReturnValue(true);
        mockPrisma.emailEvent.create.mockResolvedValue({});
    });

    it("counts a temporary bounce without suppressing the address", async () => {
        const res = await POST(request({ type: "email.bounced", data: { email_id: "provider-1", to: ["gone@example.com"], bounce: { type: "Transient" } } }));

        expect(res.status).toBe(200);
        expect(mockPrisma.email.update).toHaveBeenCalledWith({ where: { id: "email-1" }, data: { bouncedAt: expect.any(Date), status: "bounced" } });
        expect(mockPrisma.suppressionEntry.upsert).not.toHaveBeenCalled();
        // The lead is gone; a late webhook must not write the address back.
        expect(mockPrisma.emailEvent.create.mock.calls[0]![0].data.payload).not.toHaveProperty("recipient");
    });
});
