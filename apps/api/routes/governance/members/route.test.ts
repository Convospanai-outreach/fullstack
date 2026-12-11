import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma } = vi.hoisted(() => ({ mockPrisma: { team: { findUnique: vi.fn() } } }));

vi.mock("@/lib/auth", () => ({
    getCurrentContext: vi.fn().mockResolvedValue({ userId: "user-1", teamId: "team-1" }),
}));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn() } }));
vi.mock("@/lib/permissions", () => ({
    TeamRole: { ADMIN: "admin" },
    checkTeamPermission: vi.fn().mockResolvedValue(true),
}));

import { GET } from "./route";

const userRow = { id: "user-1", email: "a@example.test", name: "Ada", image: null, password: "stored-hash", phone: "000" };

describe("GET /governance/members", () => {
    beforeEach(() => {
        // Applies the query's user selection to a full row, as Prisma would.
        mockPrisma.team.findUnique.mockImplementation(async (args) => {
            const { select } = args.include.members.include.user;
            const user = select
                ? Object.fromEntries(Object.entries(userRow).filter(([key]) => select[key]))
                : userRow;
            return { name: "Team", members: [{ id: "m1", email: userRow.email, role: "owner", status: "active", user }] };
        });
    });

    it("returns only the name and image of each member's user", async () => {
        const body = await (await GET()).json();

        expect(body.members[0].user).toEqual({ name: "Ada", image: null });
        expect(body.members[0]).toMatchObject({ email: "a@example.test", role: "owner", status: "active" });
    });
});
