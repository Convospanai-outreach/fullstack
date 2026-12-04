import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockContext, mockPermission, mockStart } = vi.hoisted(() => ({ mockContext: vi.fn(), mockPermission: vi.fn(), mockStart: vi.fn() }));

vi.mock("@/lib/auth", () => ({ getCurrentContextFromRequest: mockContext }));
vi.mock("@/lib/db", () => ({ prisma: { instantlyWarmupDomain: { findMany: vi.fn().mockResolvedValue([]) }, instantlyWarmupSettings: { findUnique: vi.fn().mockResolvedValue(null) }, auditLog: { create: vi.fn().mockResolvedValue({ id: "l", createdAt: new Date() }) } } }));
vi.mock("@/lib/permissions", () => ({ checkTeamPermission: mockPermission, TeamRole: { VIEWER: "viewer", ADMIN: "admin" } }));
vi.mock("@/lib/governance/audit", () => ({ writeAuditLog: vi.fn().mockResolvedValue({ id: "l", createdAt: new Date() }), dispatchAuditWebhook: vi.fn() }));
vi.mock("@/modules/instantly-warmup/service", () => ({
    instantlyWarmupEnabled: () => process.env["INSTANTLY_WARMUP_ENABLED"] === "true",
    warmupThresholds: () => ({ minDays: 14, minScore: 90 }),
    startDomainWarmup: mockStart,
}));

import { GET, POST } from "./route";

const post = (body: unknown) => new Request("http://x/instantly/warmup", { method: "POST", body: JSON.stringify(body) }) as never;
const valid = { sendingDomain: "send.example.com", warmupEmail: "warm@example.net" };

describe("/instantly/warmup", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        process.env["INSTANTLY_WARMUP_ENABLED"] = "true";
        mockContext.mockResolvedValue({ userId: "u1", teamId: "team-1" });
        mockPermission.mockResolvedValue(true);
        mockStart.mockResolvedValue({ ok: true });
    });

    it("is not found while the flag is off", async () => {
        process.env["INSTANTLY_WARMUP_ENABLED"] = "false";
        expect((await POST(post(valid))).status).toBe(404);
        expect((await GET(new Request("http://x") as never)).status).toBe(404);
    });

    it("blocks a caller outside the team or below admin from starting warm-up", async () => {
        mockPermission.mockResolvedValue(false);
        expect((await POST(post(valid))).status).toBe(403);
        expect(mockStart).not.toHaveBeenCalled();
    });

    it("401s without a team context", async () => {
        mockContext.mockResolvedValue({ userId: null, teamId: null });
        expect((await POST(post(valid))).status).toBe(401);
    });

    it("rejects a bad domain or mailbox", async () => {
        expect((await POST(post({ sendingDomain: "not a domain", warmupEmail: "warm@example.net" }))).status).toBe(400);
        expect((await POST(post({ sendingDomain: "send.example.com", warmupEmail: "nope" }))).status).toBe(400);
    });

    it("starts warm-up for the caller's own team", async () => {
        const res = await POST(post(valid));
        expect(res.status).toBe(200);
        expect(mockStart).toHaveBeenCalledWith("team-1", "send.example.com", "warm@example.net");
    });

    it("asks for a key first when none is set", async () => {
        mockStart.mockResolvedValue({ ok: false, reason: "NO_API_KEY" });
        expect((await POST(post(valid))).status).toBe(409);
    });
});
