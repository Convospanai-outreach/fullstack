import { vi, Mock } from 'vitest';
import { checkTeamPermission, getTeamRole, hasPermission, Permission, TeamRole } from "../permissions";
import { prisma } from "@/lib/db";

vi.mock("@/lib/db", () => ({
    prisma: {
        teamMember: {
            findFirst: vi.fn()
        }
    }
}));

describe("Permissions Logic", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("should allow Admin to perform Member actions", async () => {
        (prisma.teamMember.findFirst as Mock).mockResolvedValue({ role: TeamRole.ADMIN });

        const hasPermission = await checkTeamPermission("user-1", "team-1", TeamRole.MEMBER);
        expect(hasPermission).toBe(true);
    });

    it("should deny Member to perform Admin actions", async () => {
        (prisma.teamMember.findFirst as Mock).mockResolvedValue({ role: TeamRole.MEMBER });

        const hasPermission = await checkTeamPermission("user-1", "team-1", TeamRole.ADMIN);
        expect(hasPermission).toBe(false);
    });

    it("should allow Owner to perform everything", async () => {
        (prisma.teamMember.findFirst as Mock).mockResolvedValue({ role: TeamRole.OWNER });

        expect(await checkTeamPermission("u1", "t1", TeamRole.ADMIN)).toBe(true);
        expect(await checkTeamPermission("u1", "t1", TeamRole.MEMBER)).toBe(true);
        expect(await checkTeamPermission("u1", "t1", TeamRole.VIEWER)).toBe(true);
    });

    it("should return false if not in team", async () => {
        (prisma.teamMember.findFirst as Mock).mockResolvedValue(null);
        expect(await checkTeamPermission("u1", "t1", TeamRole.MEMBER)).toBe(false);
    });
});

describe("Membership status", () => {
    // Answers like the database: the row comes back only if every field in `where` matches it.
    const storedMembership = (status: string) => {
        const row: Record<string, string> = { userId: "user-1", teamId: "team-1", role: TeamRole.OWNER, status };
        (prisma.teamMember.findFirst as Mock).mockImplementation(async ({ where }) =>
            Object.entries(where).every(([field, value]) => row[field] === value) ? { role: row['role'] } : null
        );
    };

    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("should allow an active membership", async () => {
        storedMembership("active");
        expect(await checkTeamPermission("user-1", "team-1", TeamRole.OWNER)).toBe(true);
        expect(await hasPermission("user-1", "team-1", Permission.MANAGE_BILLING)).toBe(true);
    });

    it.each(["inactive", "invited"])("should refuse an %s membership", async (status) => {
        storedMembership(status);
        expect(await getTeamRole("user-1", "team-1")).toBeNull();
        expect(await checkTeamPermission("user-1", "team-1", TeamRole.VIEWER)).toBe(false);
        expect(await hasPermission("user-1", "team-1", Permission.MANAGE_BILLING)).toBe(false);
    });
});
