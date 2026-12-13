import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockCheck, mockCredits } = vi.hoisted(() => ({ mockCheck: vi.fn(), mockCredits: vi.fn() }));

vi.mock("@/lib/auth", () => ({
    getCurrentContext: vi.fn().mockResolvedValue({ userId: "user-1", teamId: "team-1" }),
}));
vi.mock("@/modules/billing/service/billingService", () => ({
    billingService: { getTeamCredits: mockCredits, getPaymentHistory: vi.fn().mockResolvedValue([]) },
}));
vi.mock("@/lib/permissions", () => ({
    TeamRole: { ADMIN: "admin" },
    forbiddenUnlessRole: mockCheck,
}));
vi.mock("@/lib/internalError", () => ({ internalErrorMessage: () => "Internal server error" }));

import { GET } from "./route";

describe("GET /billing/usage", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockCredits.mockResolvedValue(1250);
    });

    it("answers 403, and reads nothing, below the admin role", async () => {
        mockCheck.mockResolvedValue(new Response(null, { status: 403 }));

        const res = await GET({} as any);

        expect(res.status).toBe(403);
        expect(mockCheck).toHaveBeenCalledWith("user-1", "team-1", "admin");
        expect(mockCredits).not.toHaveBeenCalled();
    });

    it("returns the balance to an admin", async () => {
        mockCheck.mockResolvedValue(null);

        const body = await (await GET({} as any)).json();

        expect(body).toEqual({ balance: 1250, history: [] });
    });
});
