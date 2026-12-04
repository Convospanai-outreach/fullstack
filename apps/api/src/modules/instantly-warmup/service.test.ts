import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma } = vi.hoisted(() => ({
    mockPrisma: {
        instantlyWarmupDomain: { findUnique: vi.fn() },
        instantlyWarmupSettings: { findUnique: vi.fn() },
    },
}));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));

import { warmupHoldForMailbox } from "./service";

const now = new Date("2026-12-20T00:00:00Z");
const warmed = { warmupStartedAt: new Date("2026-11-01T00:00:00Z"), lastHealthScore: 95 };

describe("warmupHoldForMailbox", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        process.env["INSTANTLY_WARMUP_ENABLED"] = "true";
        delete process.env["WARMUP_MIN_DAYS"];
        delete process.env["WARMUP_MIN_SCORE"];
        mockPrisma.instantlyWarmupSettings.findUnique.mockResolvedValue(null);
    });

    it("does nothing and reads nothing while the flag is off", async () => {
        process.env["INSTANTLY_WARMUP_ENABLED"] = "false";
        expect(await warmupHoldForMailbox("t1", "a@send.example.com", now)).toBeNull();
        expect(mockPrisma.instantlyWarmupDomain.findUnique).not.toHaveBeenCalled();
    });

    it("does not hold a domain with no tracked warm-up", async () => {
        mockPrisma.instantlyWarmupDomain.findUnique.mockResolvedValue(null);
        expect(await warmupHoldForMailbox("t1", "a@untracked.com", now)).toBeNull();
    });

    it("looks the domain up for this team only, case-insensitively", async () => {
        mockPrisma.instantlyWarmupDomain.findUnique.mockResolvedValue({ ...warmed });
        await warmupHoldForMailbox("t1", "A@Send.Example.COM", now);
        expect(mockPrisma.instantlyWarmupDomain.findUnique).toHaveBeenCalledWith({ where: { teamId_sendingDomain: { teamId: "t1", sendingDomain: "send.example.com" } } });
    });

    it("holds a young domain and a low-score domain, and passes a healthy one", async () => {
        mockPrisma.instantlyWarmupDomain.findUnique.mockResolvedValue({ warmupStartedAt: new Date("2026-12-15T00:00:00Z"), lastHealthScore: 99 });
        expect((await warmupHoldForMailbox("t1", "a@d.com", now))?.code).toBe("WARMUP_TOO_YOUNG");
        mockPrisma.instantlyWarmupDomain.findUnique.mockResolvedValue({ ...warmed, lastHealthScore: 60 });
        expect((await warmupHoldForMailbox("t1", "a@d.com", now))?.code).toBe("WARMUP_LOW_SCORE");
        mockPrisma.instantlyWarmupDomain.findUnique.mockResolvedValue({ ...warmed });
        expect(await warmupHoldForMailbox("t1", "a@d.com", now)).toBeNull();
    });

    it("honours WARMUP_MIN_DAYS and WARMUP_MIN_SCORE", async () => {
        process.env["WARMUP_MIN_SCORE"] = "99";
        mockPrisma.instantlyWarmupDomain.findUnique.mockResolvedValue({ ...warmed });
        expect((await warmupHoldForMailbox("t1", "a@d.com", now))?.code).toBe("WARMUP_LOW_SCORE");
    });

    it("lets a team admin override through", async () => {
        mockPrisma.instantlyWarmupDomain.findUnique.mockResolvedValue({ warmupStartedAt: null, lastHealthScore: null });
        mockPrisma.instantlyWarmupSettings.findUnique.mockResolvedValue({ warmupGateOverride: true });
        expect(await warmupHoldForMailbox("t1", "a@d.com", now)).toBeNull();
    });

    it("sends as before when the state cannot be read", async () => {
        mockPrisma.instantlyWarmupDomain.findUnique.mockRejectedValue(new Error("db down"));
        expect(await warmupHoldForMailbox("t1", "a@d.com", now)).toBeNull();
    });
});
