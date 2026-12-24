import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { lookup } from "node:dns/promises";
import dns from "node:dns";
import { webhookService } from "../service/webhookService";
import { guardedRequest } from "@/lib/safePublicFetch";
import { prisma } from "@/lib/db";
import { NonRetryableJobError } from "@/lib/queue";

// Roadmap 3.5 / S-15 (redirects) and DNS rebinding. The real guardedRequest runs
// against local servers; only DNS is stubbed.
vi.mock("@/lib/db", () => ({
    prisma: {
        webhook: { findUnique: vi.fn(), findFirst: vi.fn() },
        webhookLog: { create: vi.fn() },
    },
}));

// assertSafeWebhookUrl resolves with dns/promises; the connection itself resolves
// with dns.lookup. A rebinding attack answers the two differently.
vi.mock("node:dns/promises", () => ({ lookup: vi.fn() }));
vi.mock("node:dns", async (importActual) => {
    const actual = await importActual<typeof import("node:dns")>();
    const lookup = vi.fn();
    return { ...actual, lookup, default: { ...actual, lookup } };
});

// The real guardedRequest, wrapped so one test can stand in for an attacker-owned host.
vi.mock("@/lib/safePublicFetch", async (importActual) => {
    const actual = await importActual<typeof import("@/lib/safePublicFetch")>();
    return { ...actual, guardedRequest: vi.fn(actual.guardedRequest) };
});

function listen(handler: http.RequestListener): Promise<{ server: http.Server; port: number }> {
    return new Promise((resolve) => {
        const server = http.createServer(handler);
        server.listen(0, "127.0.0.1", () => resolve({ server, port: (server.address() as AddressInfo).port }));
    });
}

describe("WebhookService delivery against a changing DNS answer", () => {
    const servers: http.Server[] = [];

    beforeEach(() => {
        vi.clearAllMocks();
        (prisma.webhook.findUnique as Mock).mockResolvedValue({ id: "wh_1", url: "", isActive: true, secret: null });
    });

    afterEach(async () => {
        await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))));
    });

    it("refuses when the host passes the early check, then resolves to loopback at connect time", async () => {
        let hits = 0;
        const internal = await listen((_req, res) => {
            hits++;
            res.end("internal-secret");
        });
        servers.push(internal.server);
        (prisma.webhook.findUnique as Mock).mockResolvedValue({
            id: "wh_1", url: `http://rebind.example:${internal.port}/hook`, isActive: true, secret: null,
        });
        // First answer (early check): public. Second answer (the connection): loopback.
        (lookup as Mock).mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
        (dns.lookup as unknown as Mock).mockImplementation((_host: string, _opts: unknown, cb: (e: null, r: unknown) => void) =>
            cb(null, [{ address: "127.0.0.1", family: 4 }]));

        await expect(webhookService.processDelivery("wh_1", "lead.created", { id: "l1" }))
            .rejects.toThrow("That address is not a public website");

        expect(hits).toBe(0);
        expect(dns.lookup).toHaveBeenCalledTimes(1);
        expect(prisma.webhookLog.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ status: 0, error: "That address is not a public website" }),
        });
    });

    it("refuses a literal loopback address without connecting", async () => {
        let hits = 0;
        const internal = await listen((_req, res) => {
            hits++;
            res.end("internal-secret");
        });
        servers.push(internal.server);

        await expect(guardedRequest(`http://127.0.0.1:${internal.port}/`, { method: "POST", body: "{}" }))
            .rejects.toThrow("That address is not a public website");
        expect(hits).toBe(0);
    });
});

describe("WebhookService redirect handling", () => {
    // guardedRequest hands back the 302 without following it, so a delivery that
    // gets one fails without a retry.
    it("fails a 302 without retrying", async () => {
        vi.clearAllMocks();
        (lookup as Mock).mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
        (prisma.webhook.findUnique as Mock).mockResolvedValue({ id: "wh_1", url: "https://attacker.example/hook", isActive: true, secret: null });
        (guardedRequest as Mock).mockResolvedValueOnce({
            status: 302, headers: { location: "http://169.254.169.254/latest/meta-data/" }, body: "", truncated: false,
        });

        const delivery = webhookService.processDelivery("wh_1", "lead.created", { id: "l1" });
        await expect(delivery).rejects.toBeInstanceOf(NonRetryableJobError);
        await expect(delivery).rejects.toThrow("Target returned redirect 302; redirects are not followed");
        expect(guardedRequest).toHaveBeenCalledTimes(1);
    });
});
