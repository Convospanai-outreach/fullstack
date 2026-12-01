import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetActor, mockAudit, mockPrisma } = vi.hoisted(() => ({
    mockGetActor: vi.fn(),
    mockAudit: vi.fn(),
    mockPrisma: {
        user: { findUnique: vi.fn() },
        subscription: { findUnique: vi.fn(), update: vi.fn(), upsert: vi.fn() },
        plan: { findUnique: vi.fn() },
    },
}));

vi.mock("@/lib/superadmin/actor", () => ({ getSuperAdminActor: mockGetActor, auditSuperAdmin: mockAudit }));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));

import { PUT } from "./route";

function setPlan(body: unknown) {
    const req = new Request("http://localhost/api/superadmin/users/user-1/plan", { method: "PUT", body: JSON.stringify(body) });
    return PUT(req as any, { params: Promise.resolve({ id: "user-1" }) });
}

describe("PUT /api/superadmin/users/[id]/plan", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGetActor.mockResolvedValue({ id: "admin-1", email: "a@example.com", enterpriseRole: "SUPER_ADMIN" });
        mockPrisma.user.findUnique.mockResolvedValue({ id: "user-1" });
        mockPrisma.plan.findUnique.mockResolvedValue({ id: "plan-pro", name: "PRO" });
        mockPrisma.subscription.findUnique.mockResolvedValue(null);
    });

    it("puts a user on a plan without payment", async () => {
        const res = await setPlan({ planId: "plan-pro", days: 30, reason: "pilot" });
        expect(res.status).toBe(200);
        expect(mockPrisma.subscription.upsert).toHaveBeenCalled();
    });

    it("leaves a plan billed through Dodo alone, so the card isn't charged for a plan it no longer matches", async () => {
        mockPrisma.subscription.findUnique.mockResolvedValue({ planId: "plan-growth", status: "active", gateway: "DODO" });

        expect((await setPlan({ planId: "plan-pro", days: 30, reason: "pilot" })).status).toBe(409);
        expect((await setPlan({ planId: null, reason: "end" })).status).toBe(409);
        expect(mockPrisma.subscription.upsert).not.toHaveBeenCalled();
        expect(mockPrisma.subscription.update).not.toHaveBeenCalled();
    });

    it("can replace a Dodo plan that has already ended", async () => {
        mockPrisma.subscription.findUnique.mockResolvedValue({ planId: "plan-growth", status: "canceled", gateway: "DODO" });
        expect((await setPlan({ planId: "plan-pro", days: 30, reason: "pilot" })).status).toBe(200);
    });
});
