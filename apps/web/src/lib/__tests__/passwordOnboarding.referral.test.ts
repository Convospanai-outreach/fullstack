import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma, tx, mockBind } = vi.hoisted(() => ({
    mockPrisma: {
        user: { findUnique: vi.fn() },
        userInvitation: { findFirst: vi.fn() },
        $transaction: vi.fn(),
    },
    tx: {
        $queryRaw: vi.fn(),
        teamMember: { count: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
        userInvitation: { updateMany: vi.fn() },
        user: { update: vi.fn() },
        team: { create: vi.fn() },
    },
    mockBind: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/referrals", () => ({ bindTeamReferral: mockBind }));
vi.mock("@/lib/googleOnboarding", () => ({ FREE_TEAM_INITIAL_CREDITS: 50 }));

import { provisionUserTeam } from "@/lib/passwordOnboarding";

const user = (pendingReferralClickId: string | null) => ({
    id: "user-1",
    name: "New User",
    company: "Acme",
    pendingReferralClickId,
    memberships: [],
});

beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.$transaction.mockImplementation((cb: (t: typeof tx) => unknown) => cb(tx));
    mockPrisma.userInvitation.findFirst.mockResolvedValue(null);
    tx.teamMember.count.mockResolvedValue(0);
    tx.team.create.mockResolvedValue({ id: "team-1" });
});

describe("provisionUserTeam - partner referral", () => {
    it("credits the new team to the click kept at sign-up, then clears it", async () => {
        mockPrisma.user.findUnique.mockResolvedValue(user("click-1"));

        await provisionUserTeam("New@Person.com");

        expect(mockBind).toHaveBeenCalledWith(tx, { clickId: "click-1", teamId: "team-1", userId: "user-1", email: "new@person.com" });
        expect(tx.user.update).toHaveBeenCalledWith({ where: { id: "user-1" }, data: { pendingReferralClickId: null } });
    });

    it("credits nothing without a kept click", async () => {
        mockPrisma.user.findUnique.mockResolvedValue(user(null));

        await provisionUserTeam("new@person.com");

        expect(tx.team.create).toHaveBeenCalled();
        expect(mockBind).not.toHaveBeenCalled();
    });

    it("credits nothing when the person joins a team from an invitation", async () => {
        mockPrisma.user.findUnique.mockResolvedValue(user("click-1"));
        mockPrisma.userInvitation.findFirst.mockResolvedValue({ id: "inv-1", teamId: "team-x", role: "SALES_USER", inviteRequestId: null });
        tx.userInvitation.updateMany.mockResolvedValue({ count: 1 });
        tx.teamMember.findFirst.mockResolvedValue(null);

        await provisionUserTeam("new@person.com");

        expect(tx.team.create).not.toHaveBeenCalled();
        expect(mockBind).not.toHaveBeenCalled();
    });
});
