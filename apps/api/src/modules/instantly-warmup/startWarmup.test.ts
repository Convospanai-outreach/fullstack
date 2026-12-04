import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma, client } = vi.hoisted(() => ({
    mockPrisma: {
        instantlyWarmupDomain: { findUnique: vi.fn(), upsert: vi.fn() },
        instantlyWarmupSettings: { findUnique: vi.fn() },
    },
    client: { listAccounts: vi.fn(), enableWarmup: vi.fn(), getWarmupHealth: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock("./client", () => client);

import { startDomainWarmup } from "./service";

describe("startDomainWarmup", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        delete process.env["INSTANTLY_API_KEY"];
        mockPrisma.instantlyWarmupSettings.findUnique.mockResolvedValue(null);
        mockPrisma.instantlyWarmupDomain.findUnique.mockResolvedValue(null);
        client.listAccounts.mockResolvedValue([{ email: "warm@send.example.com", warmupStartedAt: null }]);
        client.enableWarmup.mockResolvedValue(undefined);
    });

    it("needs a key: neither the team's own nor the platform account", async () => {
        expect(await startDomainWarmup("t1", "send.example.com", "warm@send.example.com")).toEqual({ ok: false, reason: "NO_API_KEY" });
        expect(client.enableWarmup).not.toHaveBeenCalled();
    });

    it("uses the shared platform account when the team has no key of its own", async () => {
        process.env["INSTANTLY_API_KEY"] = "platform-key";
        expect(await startDomainWarmup("t1", "Send.Example.com", "Warm@send.example.com")).toEqual({ ok: true });
        expect(client.enableWarmup).toHaveBeenCalledWith("platform-key", ["warm@send.example.com"]);
        expect(mockPrisma.instantlyWarmupDomain.upsert).toHaveBeenCalledTimes(1);
    });

    it("refuses a mailbox another workspace already uses", async () => {
        process.env["INSTANTLY_API_KEY"] = "platform-key";
        mockPrisma.instantlyWarmupDomain.findUnique.mockResolvedValue({ teamId: "other" });
        expect(await startDomainWarmup("t1", "send.example.com", "warm@send.example.com")).toEqual({ ok: false, reason: "MAILBOX_IN_USE" });
        expect(client.enableWarmup).not.toHaveBeenCalled();
    });

    it("refuses a mailbox that is not in the Instantly account yet", async () => {
        process.env["INSTANTLY_API_KEY"] = "platform-key";
        client.listAccounts.mockResolvedValue([]);
        expect(await startDomainWarmup("t1", "send.example.com", "warm@send.example.com")).toEqual({ ok: false, reason: "MAILBOX_NOT_IN_INSTANTLY" });
        expect(mockPrisma.instantlyWarmupDomain.upsert).not.toHaveBeenCalled();
    });
});
