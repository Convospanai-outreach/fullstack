import { beforeEach, describe, expect, it, vi, Mock } from "vitest";
import crypto from "crypto";
import { logger } from "@/lib/logger";

const { mockPrisma, mockAdvanceLeadAfterReply, mockRevokeConsent, mockRecordWindow, mockEnqueueClassification } = vi.hoisted(() => ({
    mockPrisma: {
        team: { findFirst: vi.fn() },
        lead: { findFirst: vi.fn(), create: vi.fn(), count: vi.fn() },
        whatsAppMessage: { create: vi.fn(), updateMany: vi.fn() },
        $executeRaw: vi.fn(),
        $transaction: vi.fn(),
    },
    mockAdvanceLeadAfterReply: vi.fn(),
    mockRevokeConsent: vi.fn(),
    mockRecordWindow: vi.fn(),
    mockEnqueueClassification: vi.fn(),
}));

vi.mock("@/modules/inbox/inboundReplyNotifier", () => ({ updateFollowUpForInbound: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/crm/leadStageTransitions", () => ({ advanceLeadAfterReply: mockAdvanceLeadAfterReply }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/modules/whatsapp/whatsappReplyClassification", () => ({ enqueueWhatsAppReplyClassification: mockEnqueueClassification }));
vi.mock("@/modules/whatsapp/ConsentService", () => ({ ConsentService: { revokeConsent: mockRevokeConsent, recordInboundReplyWindow: mockRecordWindow } }));

const VERIFY_TOKEN = "test-verify-token";
const APP_SECRET = "test-app-secret";

function messagePayload(overrides: Partial<{ phoneNumberId: string; from: string; text: string; profileName: string }> = {}) {
    return {
        entry: [{
            id: "waba-1",
            changes: [{
                field: "messages",
                value: {
                    metadata: { phone_number_id: overrides.phoneNumberId ?? "phone-number-1" },
                    ...(overrides.profileName ? { contacts: [{ wa_id: overrides.from ?? "919876543210", profile: { name: overrides.profileName } }] } : {}),
                    messages: [{ from: overrides.from ?? "919876543210", id: "wamid.1", timestamp: "1764400000", type: "text", text: { body: overrides.text ?? "Hi there" } }],
                },
            }],
        }],
    };
}

function receiptPayload(statuses: unknown[]) {
    return { entry: [{ id: "waba-1", changes: [{ field: "messages", value: { metadata: { phone_number_id: "phone-number-1" }, statuses } }] }] };
}

function signedRequest(body: any, secret = APP_SECRET) {
    const rawBody = JSON.stringify(body);
    const signature = `sha256=${crypto.createHmac("sha256", secret).update(rawBody).digest("hex")}`;
    return new Request("http://localhost/webhooks/whatsapp", {
        method: "POST",
        headers: { "x-hub-signature-256": signature, "content-type": "application/json" },
        body: rawBody,
    });
}

describe("/webhooks/whatsapp", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        process.env["WHATSAPP_WEBHOOK_VERIFY_TOKEN"] = VERIFY_TOKEN;
        process.env["WHATSAPP_APP_SECRET"] = APP_SECRET;
        mockPrisma.team.findFirst.mockResolvedValue({ id: "team-1" });
        mockPrisma.lead.findFirst.mockResolvedValue({ id: "lead-1", teamId: "team-1" });
        mockPrisma.lead.count.mockResolvedValue(0);
        mockPrisma.whatsAppMessage.create.mockResolvedValue({ id: "msg-1" });
        mockPrisma.whatsAppMessage.updateMany.mockResolvedValue({ count: 1 });
        mockPrisma.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(mockPrisma));
        mockAdvanceLeadAfterReply.mockResolvedValue({ leadStageChanged: true });
        mockRevokeConsent.mockResolvedValue({ id: "lead-1" });
    });

    describe("GET - verification handshake", () => {
        it("echoes hub.challenge when the mode and token match", async () => {
            const { GET } = await import("./route");
            const req = new Request(
                `http://localhost/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=12345`,
            );

            const res = await GET(req as any);

            expect(res.status).toBe(200);
            expect(await res.text()).toBe("12345");
        });

        it("rejects a mismatched verify token with 403", async () => {
            const { GET } = await import("./route");
            const req = new Request(
                "http://localhost/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=12345",
            );

            const res = await GET(req as any);

            expect(res.status).toBe(403);
        });

        it("returns 503 when WHATSAPP_WEBHOOK_VERIFY_TOKEN isn't configured", async () => {
            delete process.env["WHATSAPP_WEBHOOK_VERIFY_TOKEN"];
            const { GET } = await import("./route");
            const req = new Request(
                `http://localhost/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=12345`,
            );

            const res = await GET(req as any);

            expect(res.status).toBe(503);
        });
    });

    describe("POST - signature verification", () => {
        it("rejects a request with no signature when WHATSAPP_APP_SECRET is configured", async () => {
            const { POST } = await import("./route");
            const rawBody = JSON.stringify(messagePayload());

            const res = await POST(new Request("http://localhost/webhooks/whatsapp", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: rawBody,
            }) as any);

            expect(res.status).toBe(400);
            expect(mockPrisma.whatsAppMessage.create).not.toHaveBeenCalled();
        });

        it("rejects an incorrect signature", async () => {
            const { POST } = await import("./route");
            const res = await POST(signedRequest(messagePayload(), "wrong-secret") as any);

            expect(res.status).toBe(400);
            expect(mockPrisma.whatsAppMessage.create).not.toHaveBeenCalled();
            expect(logger.warn).toHaveBeenCalledWith(
                "webhook.signature_invalid",
                expect.objectContaining({ provider: "whatsapp", reason: "invalid_signature", path: "/webhooks/whatsapp" })
            );
        });

        it("fails closed with 503 when WHATSAPP_APP_SECRET isn't configured, instead of accepting unsigned payloads", async () => {
            delete process.env["WHATSAPP_APP_SECRET"];
            const { POST } = await import("./route");
            const rawBody = JSON.stringify(messagePayload());

            const res = await POST(new Request("http://localhost/webhooks/whatsapp", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: rawBody,
            }) as any);

            expect(res.status).toBe(503);
            expect(mockPrisma.whatsAppMessage.create).not.toHaveBeenCalled();
        });

        it("rejects invalid JSON with 400", async () => {
            const { POST } = await import("./route");
            const rawBody = "not json";
            const signature = `sha256=${crypto.createHmac("sha256", APP_SECRET).update(rawBody).digest("hex")}`;

            const res = await POST(new Request("http://localhost/webhooks/whatsapp", {
                method: "POST",
                headers: { "x-hub-signature-256": signature, "content-type": "application/json" },
                body: rawBody,
            }) as any);

            expect(res.status).toBe(400);
        });
    });

    describe("POST - inbound message processing", () => {
        it("records an inbound message and advances the lead's journey", async () => {
            const { POST } = await import("./route");

            const res = await POST(signedRequest(messagePayload({ from: "919876543210", text: "Interested, tell me more" })) as any);

            expect(res.status).toBe(200);
            expect(mockPrisma.team.findFirst).toHaveBeenCalledWith({
                where: { whatsappPhoneNumberId: "phone-number-1" },
                select: { id: true },
            });
            expect(mockPrisma.lead.findFirst).toHaveBeenCalledWith({
                where: { teamId: "team-1", phone: { endsWith: "9876543210" } },
                select: { id: true, teamId: true },
            });
            expect(mockPrisma.whatsAppMessage.create).toHaveBeenCalledWith({
                data: {
                    leadId: "lead-1", teamId: "team-1", body: "Interested, tell me more", direction: "INBOUND", status: "received",
                    providerMessageId: "wamid.1", providerTimestamp: new Date(1764400000 * 1000),
                },
            });
            expect(mockAdvanceLeadAfterReply).toHaveBeenCalledWith(mockPrisma, { leadId: "lead-1", teamId: "team-1" });
        });

        it("handles a retried delivery of the same message only once", async () => {
            const { POST } = await import("./route");
            mockPrisma.whatsAppMessage.create.mockRejectedValueOnce(Object.assign(new Error("Unique constraint failed"), { code: "P2002" }));

            const res = await POST(signedRequest(messagePayload({ text: "Interested, tell me more" })) as any);

            expect(res.status).toBe(200);
            expect(mockAdvanceLeadAfterReply).not.toHaveBeenCalled();
            expect(mockEnqueueClassification).not.toHaveBeenCalled();
        });

        it("queues the reply to be judged for buying interest, since a reply alone no longer makes a lead hot", async () => {
            const { POST } = await import("./route");

            await POST(signedRequest(messagePayload({ text: "Interested, tell me more" })) as any);

            expect(mockEnqueueClassification).toHaveBeenCalledWith({ id: "msg-1", leadId: "lead-1" });
        });

        it("does not queue judging for a media placeholder or an opt-out keyword", async () => {
            const { POST } = await import("./route");
            const image = {
                entry: [{ id: "waba-1", changes: [{ field: "messages", value: { metadata: { phone_number_id: "phone-number-1" }, messages: [{ from: "919876543210", id: "wamid.2", type: "image" }] } }] }],
            };

            await POST(signedRequest(image) as any);
            await POST(signedRequest(messagePayload({ text: "STOP" })) as any);

            expect(mockEnqueueClassification).not.toHaveBeenCalled();
        });

        it("matches a stored lead phone that includes a country-code prefix or punctuation", async () => {
            mockPrisma.lead.findFirst.mockResolvedValue({ id: "lead-2", teamId: "team-1" });
            const { POST } = await import("./route");

            const res = await POST(signedRequest(messagePayload({ from: "919876543210" })) as any);

            expect(res.status).toBe(200);
            expect(mockPrisma.whatsAppMessage.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ leadId: "lead-2" }) }));
        });

        it("skips silently (200 OK) when no team owns the phone_number_id", async () => {
            mockPrisma.team.findFirst.mockResolvedValue(null);
            const { POST } = await import("./route");

            const res = await POST(signedRequest(messagePayload()) as any);

            expect(res.status).toBe(200);
            expect(mockPrisma.whatsAppMessage.create).not.toHaveBeenCalled();
        });

        it("creates a lead for an unknown sender and records their message against it", async () => {
            mockPrisma.lead.findFirst.mockResolvedValue(null);
            mockPrisma.lead.create.mockResolvedValue({ id: "lead-new", teamId: "team-1" });
            const { POST } = await import("./route");

            const res = await POST(signedRequest(messagePayload({ from: "919876543210", text: "Do you do SEO?", profileName: "Priya Nair" })) as any);

            expect(res.status).toBe(200);
            expect(mockPrisma.lead.create).toHaveBeenCalledWith({
                data: { teamId: "team-1", phone: "+919876543210", fullName: "Priya Nair", source: "WHATSAPP_INBOUND", status: "NEW" },
                select: { id: true, teamId: true },
            });
            expect(mockPrisma.whatsAppMessage.create).toHaveBeenCalledWith({
                data: expect.objectContaining({ leadId: "lead-new", body: "Do you do SEO?", direction: "INBOUND", status: "received" }),
            });
            expect(mockAdvanceLeadAfterReply).toHaveBeenCalledWith(mockPrisma, { leadId: "lead-new", teamId: "team-1" });
            expect(mockRecordWindow).toHaveBeenCalledWith("lead-new");
        });

        it("still records the message and advances the lead if opening the reply window fails", async () => {
            mockRecordWindow.mockRejectedValue(new Error("db"));
            const { POST } = await import("./route");

            const res = await POST(signedRequest(messagePayload()) as any);

            expect(res.status).toBe(200);
            expect(mockAdvanceLeadAfterReply).toHaveBeenCalled();
        });

        it("creates the lead without a name when WhatsApp sends none, and without any consent", async () => {
            mockPrisma.lead.findFirst.mockResolvedValue(null);
            mockPrisma.lead.create.mockResolvedValue({ id: "lead-new", teamId: "team-1" });
            const { POST } = await import("./route");

            await POST(signedRequest(messagePayload()) as any);

            const data = mockPrisma.lead.create.mock.calls[0][0].data;
            expect(data.fullName).toBeNull();
            expect(data).not.toHaveProperty("whatsappConsent");
            expect(data).not.toHaveProperty("consentObtained");
        });

        it("does not create a lead for a stranger whose first message is an opt-out", async () => {
            mockPrisma.lead.findFirst.mockResolvedValue(null);
            const { POST } = await import("./route");

            const res = await POST(signedRequest(messagePayload({ text: "STOP" })) as any);

            expect(res.status).toBe(200);
            expect(mockPrisma.lead.create).not.toHaveBeenCalled();
            expect(mockPrisma.whatsAppMessage.create).not.toHaveBeenCalled();
            expect(mockRevokeConsent).not.toHaveBeenCalled();
        });

        it("uses the lead a concurrent webhook just created instead of making a duplicate", async () => {
            // First look: nobody. Then, under the lock, the other webhook's lead is there.
            mockPrisma.lead.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "lead-raced", teamId: "team-1" });
            const { POST } = await import("./route");

            const res = await POST(signedRequest(messagePayload({ from: "919876543210" })) as any);

            expect(res.status).toBe(200);
            expect(mockPrisma.$executeRaw).toHaveBeenCalledTimes(1);
            expect(mockPrisma.lead.create).not.toHaveBeenCalled();
            expect(mockPrisma.whatsAppMessage.create).toHaveBeenCalledWith({
                data: expect.objectContaining({ leadId: "lead-raced", body: "Hi there", direction: "INBOUND", status: "received" }),
            });
        });

        it("creates no lead and stores nothing once the team is at its daily inbound-lead cap", async () => {
            mockPrisma.lead.findFirst.mockResolvedValue(null);
            mockPrisma.lead.count.mockResolvedValue(200);
            const { POST } = await import("./route");

            const res = await POST(signedRequest(messagePayload()) as any);

            expect(res.status).toBe(200);
            expect(mockPrisma.lead.count.mock.calls[0][0].where).toMatchObject({ teamId: "team-1", source: "WHATSAPP_INBOUND" });
            expect(mockPrisma.lead.create).not.toHaveBeenCalled();
            expect(mockPrisma.whatsAppMessage.create).not.toHaveBeenCalled();
        });

        it("still creates a lead just under the cap", async () => {
            mockPrisma.lead.findFirst.mockResolvedValue(null);
            mockPrisma.lead.count.mockResolvedValue(199);
            mockPrisma.lead.create.mockResolvedValue({ id: "lead-new", teamId: "team-1" });
            const { POST } = await import("./route");

            await POST(signedRequest(messagePayload()) as any);

            expect(mockPrisma.lead.create).toHaveBeenCalledTimes(1);
        });

        it("does not create a second lead when the sender already exists", async () => {
            const { POST } = await import("./route");

            await POST(signedRequest(messagePayload()) as any);

            expect(mockPrisma.lead.create).not.toHaveBeenCalled();
        });

        it("ignores non-message change events (e.g. a bare status-only field)", async () => {
            const { POST } = await import("./route");
            const payload = {
                entry: [{ id: "waba-1", changes: [{ field: "message_template_status_update", value: {} }] }],
            };

            const res = await POST(signedRequest(payload) as any);

            expect(res.status).toBe(200);
            expect(mockPrisma.team.findFirst).not.toHaveBeenCalled();
        });

        it("records a non-text message with a type placeholder body", async () => {
            const { POST } = await import("./route");
            const payload = {
                entry: [{
                    id: "waba-1",
                    changes: [{
                        field: "messages",
                        value: {
                            metadata: { phone_number_id: "phone-number-1" },
                            messages: [{ from: "919876543210", id: "wamid.2", type: "image" }],
                        },
                    }],
                }],
            };

            const res = await POST(signedRequest(payload) as any);

            expect(res.status).toBe(200);
            expect(mockPrisma.whatsAppMessage.create).toHaveBeenCalledWith(expect.objectContaining({
                data: expect.objectContaining({ body: "[image message]" }),
            }));
        });

        it("revokes WhatsApp consent on a STOP keyword and does not advance the lead's journey", async () => {
            const { POST } = await import("./route");

            const res = await POST(signedRequest(messagePayload({ text: "STOP" })) as any);

            expect(res.status).toBe(200);
            expect(mockRevokeConsent).toHaveBeenCalledWith("lead-1", undefined, "WhatsApp inbound opt-out keyword", "WHATSAPP");
            expect(mockAdvanceLeadAfterReply).not.toHaveBeenCalled();
            expect(mockRecordWindow).not.toHaveBeenCalled();
        });

        it("matches opt-out keywords case-insensitively with surrounding whitespace", async () => {
            const { POST } = await import("./route");

            const res = await POST(signedRequest(messagePayload({ text: "  Unsubscribe  " })) as any);

            expect(res.status).toBe(200);
            expect(mockRevokeConsent).toHaveBeenCalled();
        });

        it("does not treat a STOP-like word inside a real message as an opt-out", async () => {
            const { POST } = await import("./route");

            const res = await POST(signedRequest(messagePayload({ text: "please stop calling me at night" })) as any);

            expect(res.status).toBe(200);
            expect(mockRevokeConsent).not.toHaveBeenCalled();
            expect(mockAdvanceLeadAfterReply).toHaveBeenCalled();
        });

        describe("delivery receipts for outbound sends", () => {
            const updateWhere = (from: string[]) => ({ providerMessageId: "wamid.OUT", direction: "OUTBOUND", status: { in: from } });

            it.each([
                ["delivered", ["sent"]],
                ["read", ["sent", "delivered"]],
                ["failed", ["sent"]],
            ])("moves an outbound row to %s only from an earlier status", async (status, from) => {
                const { POST } = await import("./route");

                const res = await POST(signedRequest(receiptPayload([{ id: "wamid.OUT", status, timestamp: "1764400000", recipient_id: "919876543210" }])) as any);

                expect(res.status).toBe(200);
                expect(mockPrisma.whatsAppMessage.updateMany).toHaveBeenCalledTimes(1);
                expect(mockPrisma.whatsAppMessage.updateMany).toHaveBeenCalledWith({ where: updateWhere(from), data: { status } });
                expect(mockPrisma.whatsAppMessage.create).not.toHaveBeenCalled();
                expect(mockAdvanceLeadAfterReply).not.toHaveBeenCalled();
            });

            it("ignores 'sent' (the stored default) and statuses it doesn't track", async () => {
                const { POST } = await import("./route");

                const res = await POST(signedRequest(receiptPayload([
                    { id: "wamid.OUT", status: "sent" },
                    { id: "wamid.OUT", status: "deleted" },
                    { id: "wamid.OUT", status: "constructor" },
                    { status: "delivered" },
                    { id: 42, status: "read" },
                    null,
                ])) as any);

                expect(res.status).toBe(200);
                expect(mockPrisma.whatsAppMessage.updateMany).not.toHaveBeenCalled();
            });

            it("applies every receipt in one delivery, in order", async () => {
                const { POST } = await import("./route");

                await POST(signedRequest(receiptPayload([
                    { id: "wamid.A", status: "delivered" },
                    { id: "wamid.B", status: "read" },
                ])) as any);

                expect(mockPrisma.whatsAppMessage.updateMany.mock.calls.map((call: any[]) => [call[0].where.providerMessageId, call[0].data.status]))
                    .toEqual([["wamid.A", "delivered"], ["wamid.B", "read"]]);
            });

            it("logs a failed delivery's error code without the message or recipient", async () => {
                const { POST } = await import("./route");

                await POST(signedRequest(receiptPayload([
                    { id: "wamid.OUT", status: "failed", recipient_id: "919876543210", errors: [{ code: 131026, title: "Message undeliverable" }] },
                ])) as any);

                expect(logger.warn).toHaveBeenCalledWith("[WhatsApp Webhook] An outbound message failed to deliver", { code: 131026, title: "Message undeliverable" });
            });

            it("stays quiet when the receipt matches no outbound row (a retry or an unknown id)", async () => {
                mockPrisma.whatsAppMessage.updateMany.mockResolvedValue({ count: 0 });
                const { POST } = await import("./route");

                const res = await POST(signedRequest(receiptPayload([{ id: "wamid.OUT", status: "failed", errors: [{ code: 1, title: "x" }] }])) as any);

                expect(res.status).toBe(200);
                expect(logger.warn).not.toHaveBeenCalled();
            });

            it("returns 500 when the update throws, so Meta retries the receipt", async () => {
                mockPrisma.whatsAppMessage.updateMany.mockRejectedValue(new Error("db unavailable"));
                const { POST } = await import("./route");

                const res = await POST(signedRequest(receiptPayload([{ id: "wamid.OUT", status: "read" }])) as any);

                expect(res.status).toBe(500);
            });

            it("handles a delivery that carries both a receipt and a new inbound message", async () => {
                const { POST } = await import("./route");
                const payload = messagePayload();
                (payload.entry[0] as any).changes[0].value.statuses = [{ id: "wamid.OUT", status: "delivered" }];

                const res = await POST(signedRequest(payload) as any);

                expect(res.status).toBe(200);
                expect(mockPrisma.whatsAppMessage.updateMany).toHaveBeenCalledTimes(1);
                expect(mockPrisma.whatsAppMessage.create).toHaveBeenCalledTimes(1);
            });
        });

        it("returns 500 when processing throws unexpectedly, so Meta retries delivery", async () => {
            mockPrisma.team.findFirst.mockRejectedValue(new Error("db unavailable"));
            const { POST } = await import("./route");

            const res = await POST(signedRequest(messagePayload()) as any);

            expect(res.status).toBe(500);
        });
    });
});
