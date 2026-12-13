import { vi } from "vitest";

const { mockPrisma, mockHeaders, auditLog } = vi.hoisted(() => ({
    mockPrisma: { user: { findUnique: vi.fn() }, teamMember: { findFirst: vi.fn() } },
    mockHeaders: vi.fn(),
    auditLog: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/redis", () => ({ safeGet: vi.fn().mockResolvedValue(null), safeSet: vi.fn() }));
vi.mock("@/modules/audit/auditService", () => ({ AuditService: { log: auditLog } }));
vi.mock("next/headers", () => ({ cookies: vi.fn(), headers: mockHeaders }));
vi.mock("next-auth/providers/google", () => ({ default: vi.fn(() => ({ id: "google" })) }));
vi.mock("@next-auth/prisma-adapter", () => ({ PrismaAdapter: vi.fn(() => ({})) }));

import { authOptions } from "../auth";

const jwt = authOptions.callbacks!.jwt! as unknown as (params: any) => Promise<Record<string, unknown>>;
const events = authOptions.events! as unknown as Record<"signIn" | "signOut", (message: any) => Promise<void>>;

const row = (teamId: string, productMode: string, productSurface: string) => ({
    teamId,
    team: { organizationPolicy: { productMode, productSurface } },
});

// A user whose oldest row is an inactive membership and who has a newer active one.
// Answers the way the database would: only a status filter leaves the inactive row out.
function memberships(args: any) {
    return args.where.status === "active"
        ? row("team_active", "GROWTH", "runtime")
        : row("team_inactive", "ENTERPRISE_CORE", "outreach");
}

describe("team membership reads in the NextAuth callbacks", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockHeaders.mockResolvedValue(new Headers());
        auditLog.mockResolvedValue(undefined);
        mockPrisma.user.findUnique.mockResolvedValue({ suspendedAt: null, sessionVersion: 0, subscription: null });
        mockPrisma.teamMember.findFirst.mockImplementation(async (args: any) => memberships(args));
    });

    it("takes product claims from the oldest active membership", async () => {
        const token = await jwt({ token: { id: "u-claims", claimsRefreshedAt: 0 } });

        expect(token["productMode"]).toBe("GROWTH");
        expect(token["productSurface"]).toBe("runtime");
        expect(mockPrisma.teamMember.findFirst).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { userId: "u-claims", status: "active" },
                orderBy: { createdAt: "asc" },
            }),
        );
    });

    // Joining a team asks for this, so a changed role applies at once.
    it("re-reads the role on a session update, ignoring anything the browser sends", async () => {
        mockPrisma.user.findUnique.mockResolvedValue({ suspendedAt: null, sessionVersion: 0, subscription: null, enterpriseRole: "CALLER" });
        const fresh = { id: "u-update", plan: "FREE", productMode: "GROWTH", productSurface: "outreach", enterpriseRole: "SALES_USER", claimsRefreshedAt: Date.now() };

        const token = await jwt({ token: { ...fresh }, trigger: "update", session: { enterpriseRole: "SYSTEM_ADMIN" } });

        expect(token["enterpriseRole"]).toBe("CALLER");
    });

    it("records a sign-in against an active team", async () => {
        await events.signIn({ user: { id: "u-in", email: "u-in@example.com" } });

        expect(auditLog.mock.calls[0]?.[0]).toBe("team_active");
    });

    it("records a sign-out against an active team", async () => {
        await events.signOut({ token: { id: "u-out", email: "u-out@example.com" } });

        expect(auditLog.mock.calls[0]?.[0]).toBe("team_active");
    });

    // Deactivation does not stop a user signing in, so the entry must not be lost.
    it("still records sign-in and sign-out when no membership is active", async () => {
        mockPrisma.teamMember.findFirst.mockImplementation(async (args: any) =>
            args.where.status ? null : row("team_inactive", "ENTERPRISE_CORE", "outreach"),
        );

        await events.signIn({ user: { id: "u-in-off", email: "u-in-off@example.com" } });
        await events.signOut({ token: { id: "u-out-off", email: "u-out-off@example.com" } });

        expect(auditLog.mock.calls.map((call) => [call[0], call[2]])).toEqual([
            ["team_inactive", "USER_LOGIN"],
            ["team_inactive", "USER_LOGOUT"],
        ]);
    });
});
