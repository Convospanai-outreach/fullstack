import { vi, Mock } from "vitest";
import { prisma } from "@/lib/db";
import { authOptions } from "@/lib/auth";

vi.mock("@/lib/db", () => ({
    prisma: {
        user: {
            findUnique: vi.fn(),
        },
        teamMember: {
            findFirst: vi.fn(),
        },
    },
}));

const { auditLog } = vi.hoisted(() => ({ auditLog: vi.fn() }));
vi.mock("@/modules/audit/auditService", () => ({ AuditService: { log: auditLog } }));

vi.mock("@/lib/redis", () => ({ safeGet: vi.fn().mockResolvedValue(null), safeSet: vi.fn() }));

const jwt = authOptions.callbacks!.jwt! as unknown as (params: any) => Promise<Record<string, unknown>>;

const row = (status: string, productMode: string, productSurface: string) => ({
    status,
    team: { organizationPolicy: { productMode, productSurface } },
});

describe("team membership read in the NextAuth token callback", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        // A user whose oldest row is an inactive membership and who has a newer active one.
        // Answers the way the database would: only a status filter leaves the inactive row out.
        (prisma.user.findUnique as Mock).mockImplementation(async (args: any) => {
            const rows = [row("inactive", "ENTERPRISE_CORE", "outreach"), row("active", "GROWTH", "runtime")];
            const status = args.select.memberships.where?.status;
            return { memberships: rows.filter((r) => !status || r.status === status).slice(0, 1) };
        });
    });

    test("takes product claims from the oldest active membership", async () => {
        const token = await jwt({ token: { id: "user_1" } });

        expect(token["productMode"]).toBe("GROWTH");
        expect(token["productSurface"]).toBe("runtime");
        expect((prisma.user.findUnique as Mock).mock.calls[0][0].select.memberships).toMatchObject({
            where: { status: "active" },
            orderBy: { createdAt: "asc" },
            take: 1,
        });
    });

    // Deactivation does not stop a user signing in, so the entry must not be lost.
    test("still records a sign-in when no membership is active", async () => {
        (prisma.teamMember.findFirst as Mock).mockImplementation(async (args: any) =>
            args.where.status ? null : { teamId: "team_inactive" },
        );

        await authOptions.events!.signIn!({ user: { id: "user_2", email: "user_2@example.com" } } as any);

        expect(auditLog.mock.calls[0]?.[0]).toBe("team_inactive");
    });
});
