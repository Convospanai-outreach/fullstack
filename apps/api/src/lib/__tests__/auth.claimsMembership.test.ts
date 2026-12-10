import { vi, Mock } from "vitest";
import { prisma } from "@/lib/db";
import { authOptions } from "@/lib/auth";

vi.mock("@/lib/db", () => ({
    prisma: {
        user: {
            findUnique: vi.fn(),
        },
    },
}));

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
});
