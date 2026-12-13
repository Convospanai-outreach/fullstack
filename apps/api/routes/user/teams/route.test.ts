import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockUserId, findMany } = vi.hoisted(() => ({ mockUserId: vi.fn(), findMany: vi.fn() }));
vi.mock("@/lib/auth", () => ({ getUserIdFromRequest: mockUserId }));
vi.mock("@/lib/db", () => ({ prisma: { teamMember: { findMany } } }));

import { GET } from "./route";

const get = () => GET(new Request("http://localhost/api/user/teams") as any);

describe("GET /api/user/teams", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        findMany.mockResolvedValue([
            { team: { id: "a", name: "First" }, role: "owner" },
            { team: { id: "b", name: "Second" }, role: "member" },
        ]);
    });

    it("lists every active team, oldest first, before a workspace is chosen", async () => {
        mockUserId.mockResolvedValue("u1");

        const { teams } = await (await get()).json();

        expect(teams.map((t: { id: string }) => t.id)).toEqual(["a", "b"]);
        expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: { userId: "u1", status: "active" },
            orderBy: { createdAt: "asc" },
        }));
    });

    it("refuses a signed-out request", async () => {
        mockUserId.mockResolvedValue(null);

        expect((await get()).status).toBe(401);
    });
});
