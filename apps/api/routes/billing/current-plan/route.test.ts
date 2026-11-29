import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ context: vi.fn(), status: vi.fn() }));
vi.mock("@/lib/auth", () => ({ getCurrentContext: m.context }));
vi.mock("@/modules/billing/service/billingService", () => ({ billingService: { getSubscriptionStatus: m.status } }));

import { GET } from "./route";

describe("GET /billing/current-plan", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        m.context.mockResolvedValue({ userId: "user-1", teamId: "team-1" });
    });

    it("returns only the plan name and whether it is active", async () => {
        m.status.mockResolvedValue({ active: true, plan: "PRO", currentPeriodEnd: new Date(), credits: 500 });

        const body = await (await GET(new Request("http://localhost/billing/current-plan"))).json();

        expect(body).toEqual({ plan: "PRO", active: true });
        expect(m.status).toHaveBeenCalledWith("team-1");
    });

    it("reports free when the subscription has lapsed", async () => {
        m.status.mockResolvedValue({ active: false, plan: "PRO", currentPeriodEnd: new Date(0), credits: 500 });

        const body = await (await GET(new Request("http://localhost/billing/current-plan"))).json();

        expect(body).toEqual({ plan: "free", active: false });
    });

    it("returns 401 without a team", async () => {
        m.context.mockResolvedValue({ userId: "user-1", teamId: null });

        const res = await GET(new Request("http://localhost/billing/current-plan"));

        expect(res.status).toBe(401);
        expect(m.status).not.toHaveBeenCalled();
    });
});
