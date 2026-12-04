import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockContext, mockPermission, mockPrisma, mockAudit } = vi.hoisted(() => {
    const tx = { instantlyWarmupSettings: { upsert: vi.fn() } };
    return {
        mockContext: vi.fn(),
        mockPermission: vi.fn(),
        mockAudit: vi.fn(),
        mockPrisma: {
            instantlyWarmupSettings: { findUnique: vi.fn() },
            $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
            tx,
        },
    };
});

vi.mock("@/lib/auth", () => ({ getCurrentContextFromRequest: mockContext }));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/permissions", () => ({ checkTeamPermission: mockPermission, TeamRole: { VIEWER: "viewer", ADMIN: "admin" } }));
vi.mock("@/lib/governance/audit", () => ({ writeAuditLog: mockAudit, dispatchAuditWebhook: vi.fn() }));

import { GET, PUT } from "./route";

const put = (body: unknown) => new Request("http://x/settings/instantly", { method: "PUT", body: JSON.stringify(body) }) as never;
const get = () => new Request("http://x/settings/instantly") as never;

describe("/settings/instantly", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        process.env["INSTANTLY_WARMUP_ENABLED"] = "true";
        process.env["ENCRYPTION_KEY"] = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
        mockContext.mockResolvedValue({ userId: "u1", teamId: "team-1" });
        mockPermission.mockResolvedValue(true);
        mockAudit.mockResolvedValue({ id: "log-1", createdAt: new Date() });
        mockPrisma.instantlyWarmupSettings.findUnique.mockResolvedValue(null);
    });

    it("is not found while the feature flag is off", async () => {
        process.env["INSTANTLY_WARMUP_ENABLED"] = "false";
        expect((await GET(get())).status).toBe(404);
        expect((await PUT(put({ warmupGateOverride: true }))).status).toBe(404);
    });

    it("401s without a team context", async () => {
        mockContext.mockResolvedValue({ userId: null, teamId: null });
        expect((await GET(get())).status).toBe(401);
    });

    it("blocks a caller without team access, and a non-admin from changing settings", async () => {
        mockPermission.mockResolvedValue(false);
        expect((await GET(get())).status).toBe(403);
        expect((await PUT(put({ warmupGateOverride: true }))).status).toBe(403);
        expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    });

    it("never returns the key", async () => {
        mockPrisma.instantlyWarmupSettings.findUnique.mockResolvedValue({ encryptedApiKey: "cipher", warmupGateOverride: false });
        const body = await (await GET(get())).json();
        expect(body.hasTeamKey).toBe(true);
        expect(JSON.stringify(body)).not.toContain("cipher");
    });

    it("stores the key encrypted, scoped to the caller's team, and audit-logs without the key", async () => {
        const res = await PUT(put({ apiKey: "instantly-key-0123456789" }));
        expect(res.status).toBe(200);
        const upsert = mockPrisma.tx.instantlyWarmupSettings.upsert.mock.calls[0]?.[0];
        expect(upsert.where).toEqual({ teamId: "team-1" });
        expect(upsert.update.encryptedApiKey).not.toContain("instantly-key-0123456789");
        expect(mockAudit.mock.calls[0]?.[1]).toMatchObject({ actorId: "u1", orgId: "team-1", action: "INSTANTLY_KEY_SET" });
        expect(JSON.stringify(mockAudit.mock.calls)).not.toContain("instantly-key-0123456789");
    });

    it("audit-logs turning the warm-up override on, with who did it", async () => {
        await PUT(put({ warmupGateOverride: true }));
        expect(mockPrisma.tx.instantlyWarmupSettings.upsert.mock.calls[0]?.[0].update).toMatchObject({ warmupGateOverride: true, overrideBy: "u1" });
        expect(mockAudit.mock.calls[0]?.[1]).toMatchObject({ action: "INSTANTLY_WARMUP_OVERRIDE_ENABLED", actorId: "u1", orgId: "team-1" });
    });
});
