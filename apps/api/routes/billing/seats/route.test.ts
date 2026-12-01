import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma, mockCreateOrder, mockAuthorizeRole, state, mockDodo } = vi.hoisted(() => ({
    mockPrisma: { team: { findUnique: vi.fn() } },
    mockCreateOrder: vi.fn(),
    mockAuthorizeRole: vi.fn(),
    state: { perSeatOn: true, subscription: null as any },
    mockDodo: { subscriptions: { changePlan: vi.fn() } },
}));

vi.mock("@/lib/auth", () => ({ getCurrentContext: async () => ({ userId: "user-1", teamId: "team-1" }) }));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/permissions", () => ({ TeamRole: { ADMIN: "admin" }, authorizeRole: mockAuthorizeRole }));
vi.mock("@/modules/billing/service/billingService", () => ({ billingService: { createOrder: mockCreateOrder } }));
vi.mock("@/lib/dodo", () => ({
    dodo: mockDodo,
    dodoProductId: (name: string) => (name === "GROWTH" ? "pdt_growth" : null),
}));
vi.mock("@/modules/billing/service/seats", () => ({
    isPerSeatBillingOn: async () => state.perSeatOn,
    getTeamSubscription: async () => state.subscription,
    checkSeatsAvailable: async () => ({ enforced: true, fits: true, paidSeats: 2, used: 2, needed: 2 }),
}));

const DAY = 24 * 60 * 60 * 1000;
const subscription = (over: Record<string, unknown> = {}) => ({
    id: "sub-row",
    planId: "plan-growth",
    status: "active",
    gateway: "RAZORPAY",
    externalSubscriptionId: null,
    billingInterval: "MONTH",
    seats: 2,
    currentPeriodEnd: new Date(Date.now() + 15 * DAY),
    plan: { name: "GROWTH", monthlyPrice: 9900, yearlyPrice: 94800 },
    ...over,
});

const post = (body: unknown) => new Request("http://localhost/billing/seats", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
});

describe("/billing/seats", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        state.perSeatOn = true;
        state.subscription = subscription();
        mockAuthorizeRole.mockResolvedValue(undefined);
        mockPrisma.team.findUnique.mockResolvedValue({ billingCountry: "IN", billingState: "Delhi" });
        mockCreateOrder.mockResolvedValue({ id: "order_s", amount: 11682, currency: "INR" });
        mockDodo.subscriptions.changePlan.mockResolvedValue(undefined);
    });

    it("prices added Razorpay seats for the rest of the period, plus GST, as a seats order", async () => {
        const { POST } = await import("./route");
        const response = await POST(post({ seats: 4 }));

        expect(response.status).toBe(200);
        const [amount, currency, , notes] = mockCreateOrder.mock.calls[0];
        // Two seats x 9900 x about half a month = about 9900 before GST.
        expect(notes).toMatchObject({ type: "seats", subscriptionId: "sub-row", seats: 4, teamId: "team-1", userId: "user-1", taxType: "CGST_SGST" });
        expect(notes.taxableValue).toBeGreaterThanOrEqual(9899);
        expect(notes.taxableValue).toBeLessThanOrEqual(9900);
        expect(amount).toBe(notes.taxableValue + notes.taxAmount);
        expect(currency).toBe("INR");
    });

    it("charges a Dodo subscription's card through a prorated plan change", async () => {
        state.subscription = subscription({ gateway: "DODO", externalSubscriptionId: "sub_dodo" });
        const { POST } = await import("./route");
        const response = await POST(post({ seats: 5 }));

        expect(response.status).toBe(200);
        expect(mockDodo.subscriptions.changePlan).toHaveBeenCalledWith("sub_dodo", {
            product_id: "pdt_growth",
            quantity: 5,
            proration_billing_mode: "prorated_immediately",
            on_payment_failure: "prevent_change",
        });
        expect(mockCreateOrder).not.toHaveBeenCalled();
    });

    it("does not lower seats here", async () => {
        const { POST } = await import("./route");
        const response = await POST(post({ seats: 2 }));
        expect(response.status).toBe(400);
        expect(mockCreateOrder).not.toHaveBeenCalled();
    });

    it("needs a current paid plan", async () => {
        state.subscription = subscription({ currentPeriodEnd: new Date(Date.now() - DAY) });
        const { POST } = await import("./route");
        expect((await POST(post({ seats: 3 }))).status).toBe(400);
        state.subscription = subscription({ gateway: "MANUAL" });
        expect((await POST(post({ seats: 3 }))).status).toBe(400);
        expect(mockCreateOrder).not.toHaveBeenCalled();
    });

    it("is closed while the per-seat switch is off", async () => {
        state.perSeatOn = false;
        const { POST } = await import("./route");
        expect((await POST(post({ seats: 3 }))).status).toBe(400);
    });

    it("requires an admin", async () => {
        mockAuthorizeRole.mockRejectedValue(new Error("Forbidden"));
        const { POST } = await import("./route");
        await expect(POST(post({ seats: 3 }))).rejects.toThrow("Forbidden");
        expect(mockCreateOrder).not.toHaveBeenCalled();
    });

    it("reports seats paid for and in use", async () => {
        const { GET } = await import("./route");
        const body = await (await GET()).json();
        expect(body).toEqual({ perSeat: true, enforced: true, paidSeats: 2, usedSeats: 2, gateway: "RAZORPAY" });
    });
});
