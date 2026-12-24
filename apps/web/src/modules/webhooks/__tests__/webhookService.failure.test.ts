import { vi, Mock } from 'vitest';
import { lookup } from "node:dns/promises";
import { webhookService, assertSafeWebhookUrl } from "../service/webhookService";
import { prisma } from "@/lib/db";
import { guardedRequest } from "@/lib/safePublicFetch";

// Mock prisma and the guarded request
vi.mock("@/lib/db", () => ({
    prisma: {
        webhook: {
            findUnique: vi.fn(),
        },
        webhookLog: {
            create: vi.fn(),
        },
    },
}));

// Keep the SSRF guard's DNS resolution hermetic in tests.
vi.mock("node:dns/promises", () => ({
    lookup: vi.fn(),
}));

// Delivery goes through guardedRequest, which checks the address it connects to.
// It is mocked here; safePublicFetch.test.ts runs the real one.
vi.mock("@/lib/safePublicFetch", () => ({ guardedRequest: vi.fn() }));
const reply = (status: number, body = "") => ({ status, headers: {}, body, truncated: false });

describe("WebhookService Failure scenarios", () => {
    const webhookId = "wh_123";
    const event = "lead.created";
    const payload = { id: "lead_1", email: "test@example.com" };

    beforeEach(() => {
        vi.clearAllMocks();
        (lookup as Mock).mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
    });

    test("should log failure and throw when target returns 500", async () => {
        (prisma.webhook.findUnique as Mock).mockResolvedValue({
            id: webhookId,
            url: "https://example.com/webhook",
            isActive: true,
            secret: "shhh",
        });

        (guardedRequest as Mock).mockResolvedValue(reply(500, "Internal Server Error"));

        await expect(webhookService.processDelivery(webhookId, event, payload))
            .rejects.toThrow("Target returned 500");

        expect(prisma.webhookLog.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                webhookId,
                status: 500,
                error: "Target returned 500",
                response: { content: "Internal Server Error" },
            }),
        });
    });

    test("should log failure and throw when network error occurs", async () => {
        (prisma.webhook.findUnique as Mock).mockResolvedValue({
            id: webhookId,
            url: "https://example.com/webhook",
            isActive: true,
        });

        (guardedRequest as Mock).mockRejectedValue(new Error("DNS Resolution Failed"));

        await expect(webhookService.processDelivery(webhookId, event, payload))
            .rejects.toThrow("DNS Resolution Failed");

        expect(prisma.webhookLog.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                webhookId,
                status: 0,
                error: "DNS Resolution Failed",
            }),
        });
    });

    test("should skip delivery if webhook is inactive", async () => {
        (prisma.webhook.findUnique as Mock).mockResolvedValue({
            id: webhookId,
            isActive: false,
        });

        await webhookService.processDelivery(webhookId, event, payload);

        expect(guardedRequest).not.toHaveBeenCalled();
        expect(prisma.webhookLog.create).not.toHaveBeenCalled();
    });

    test("should not dispatch to a URL that resolves to a private address", async () => {
        (prisma.webhook.findUnique as Mock).mockResolvedValue({
            id: webhookId,
            url: "https://internal.example.com/webhook",
            isActive: true,
        });
        (lookup as Mock).mockResolvedValue([{ address: "169.254.169.254", family: 4 }]);

        await expect(webhookService.processDelivery(webhookId, event, payload))
            .rejects.toThrow("Webhook URL resolves to a non-public address");

        expect(guardedRequest).not.toHaveBeenCalled();
    });

    test("should abort delivery once the timeout elapses", async () => {
        (prisma.webhook.findUnique as Mock).mockResolvedValue({
            id: webhookId,
            url: "https://example.com/webhook",
            isActive: true,
        });

        let passedSignal: AbortSignal | undefined;
        (guardedRequest as Mock).mockImplementation((_url: string, init: { signal?: AbortSignal }) => {
            passedSignal = init.signal;
            return Promise.reject(new Error("aborted"));
        });

        await expect(webhookService.processDelivery(webhookId, event, payload))
            .rejects.toThrow("aborted");

        expect(passedSignal).toBeInstanceOf(AbortSignal);
    });
});

describe("assertSafeWebhookUrl", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        (lookup as Mock).mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
    });

    test("allows a public https URL", async () => {
        await expect(assertSafeWebhookUrl("https://example.com/hook")).resolves.toBeUndefined();
    });

    test.each([
        ["loopback", "127.0.0.1", 4],
        ["private class A", "10.1.2.3", 4],
        ["private class C", "192.168.1.10", 4],
        ["link-local metadata", "169.254.169.254", 4],
        ["IPv6 loopback", "::1", 6],
        ["IPv6 unique-local", "fd00::1", 6],
    ])("rejects %s", async (_label, address, family) => {
        (lookup as Mock).mockResolvedValue([{ address, family }]);
        await expect(assertSafeWebhookUrl("https://anything.example/hook"))
            .rejects.toThrow("non-public address");
    });

    test("rejects non-http protocols", async () => {
        await expect(assertSafeWebhookUrl("file:///etc/passwd"))
            .rejects.toThrow("is not allowed");
    });

    test("rejects a malformed URL", async () => {
        await expect(assertSafeWebhookUrl("not-a-url"))
            .rejects.toThrow("not a valid URL");
    });
});
