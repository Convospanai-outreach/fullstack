import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetCurrentContext, mockPrisma } = vi.hoisted(() => ({
    mockGetCurrentContext: vi.fn(),
    mockPrisma: {
        user: { findUnique: vi.fn() },
        teamMember: { findFirst: vi.fn() },
        team: { create: vi.fn() },
    },
}));

vi.mock("@/lib/auth", () => ({ getCurrentContext: mockGetCurrentContext }));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));

import { GET } from "./route";

const members = [{ id: "member-1", email: "a@example.test", role: "owner", status: "active" }];
const row = { id: "team-1", name: "Acme", members, aiConfig: { apiKey: "stored-key" }, crystalApiKeyEnc: { data: "stored-key" } };
// Applies the query's `select` to a full row, as Prisma would.
const teamFor = (args?: { select?: Record<string, unknown> }) =>
    Object.fromEntries(Object.entries(row).filter(([key]) => !args?.select || key in args.select));

describe("GET /api/team", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGetCurrentContext.mockResolvedValue({ userId: "user-1", teamId: "team-1" });
        mockPrisma.user.findUnique.mockResolvedValue({ id: "user-1", name: "A", email: "a@example.test" });
        mockPrisma.teamMember.findFirst.mockImplementation(async (args) => ({ id: "member-1", team: teamFor(args.include.team) }));
        mockPrisma.team.create.mockImplementation(async (args) => teamFor(args));
    });

    it("returns only the team's id, name and members", async () => {
        expect(await (await GET()).json()).toEqual({ id: "team-1", name: "Acme", members });
    });

    it("returns the same fields for a team it has just created", async () => {
        mockPrisma.teamMember.findFirst.mockResolvedValue(null);

        expect(await (await GET()).json()).toEqual({ id: "team-1", name: "Acme", members });
    });
});
