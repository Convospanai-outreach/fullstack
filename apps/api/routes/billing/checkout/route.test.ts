import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma, mockGetCurrentContext, mockCreateOrder, mockAuthorizeRole, seatState, mockDodo } = vi.hoisted(() => ({
    mockPrisma: {
        plan: { findUnique: vi.fn() },
        team: { update: vi.fn() },
        user: { findUnique: vi.fn() },
    },
    // Per-seat switch, Dodo keys, the team's seats in use and its subscription, set per test.
    seatState: { perSeatOn: false, dodoConfigured: false, used: 1, subscription: null as any },
    mockDodo: {
        checkoutSessions: { create: vi.fn() },
        subscriptions: { changePlan: vi.fn() },
    },
    mockGetCurrentContext: vi.fn(),
    mockCreateOrder: vi.fn(),
    mockAuthorizeRole: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ getCurrentContext: mockGetCurrentContext }));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/permissions", () => ({
    TeamRole: { ADMIN: "admin" },
    authorizeRole: mockAuthorizeRole,
}));
vi.mock("@/modules/billing/service/billingService", () => ({
    billingService: { createOrder: mockCreateOrder },
}));
vi.mock("@/modules/billing/service/seats", () => ({
    isPerSeatBillingOn: async () => seatState.perSeatOn,
    countTeamSeats: async () => seatState.used,
    getTeamSubscription: async () => seatState.subscription,
}));
vi.mock("@/lib/dodo", () => ({
    dodo: mockDodo,
    get isDodoConfigured() { return seatState.dodoConfigured; },
    dodoProductId: (name: string) => ({ PRO: "pdt_pro", GROWTH: "pdt_growth", ENTERPRISE: "pdt_ent" } as Record<string, string>)[name] ?? null,
}));
vi.mock("@/lib/appUrl", () => ({ appUrl: (path: string) => `https://app.example.com${path}` }));

function jsonRequest(body: any) {
    return new Request("http://localhost/billing/checkout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
    });
}

describe("/billing/checkout", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGetCurrentContext.mockResolvedValue({ userId: "user-1", teamId: "team-1" });
        mockAuthorizeRole.mockResolvedValue(undefined);
        mockPrisma.team.update.mockResolvedValue({});
        mockCreateOrder.mockResolvedValue({ id: "order_1", amount: 4900, currency: "USD" });
        Object.assign(seatState, { perSeatOn: false, dodoConfigured: false, used: 1, subscription: null });
        mockPrisma.user.findUnique.mockResolvedValue({ email: "owner@example.com", name: "Owner" });
        mockDodo.checkoutSessions.create.mockResolvedValue({ session_id: "cks_1", checkout_url: "https://test.checkout.dodopayments.com/cks_1" });
        mockDodo.subscriptions.changePlan.mockResolvedValue(undefined);
    });

    it("rejects when billing country is missing", async () => {
        const { POST } = await import("./route");
        const response = await POST(jsonRequest({ planId: "starter" }) as any);
        expect(response.status).toBe(400);
        expect(mockCreateOrder).not.toHaveBeenCalled();
    });

    it("rejects an India billing address without a state", async () => {
        const { POST } = await import("./route");
        const response = await POST(jsonRequest({ planId: "starter", country: "IN" }) as any);
        expect(response.status).toBe(400);
        expect(mockCreateOrder).not.toHaveBeenCalled();
    });

    it("resolves the Growth plan alias, adds GST on top for a Delhi customer, and requires ADMIN", async () => {
        mockPrisma.plan.findUnique.mockResolvedValue({ id: "plan-growth", name: "GROWTH", monthlyPrice: 9900 });

        const { POST } = await import("./route");
        const response = await POST(jsonRequest({ planId: "growth", country: "IN", state: "Delhi" }) as any);

        expect(response.status).toBe(200);
        expect(mockAuthorizeRole).toHaveBeenCalledWith("user-1", "team-1", "admin");
        expect(mockPrisma.plan.findUnique).toHaveBeenCalledWith({ where: { name: "GROWTH" } });
        expect(mockCreateOrder).toHaveBeenCalledWith(
            11682, // 9900 + 18% GST, added on top
            expect.any(String),
            expect.any(String),
            expect.objectContaining({
                userId: "user-1",
                teamId: "team-1",
                planId: "plan-growth",
                country: "IN",
                state: "Delhi",
                taxableValue: 9900,
                taxAmount: 1782,
                taxType: "CGST_SGST",
                taxRate: 18,
            })
        );
    });

    it("does not create an order when the caller is not ADMIN", async () => {
        mockAuthorizeRole.mockRejectedValue(new Error("Forbidden"));
        mockPrisma.plan.findUnique.mockResolvedValue({ id: "plan-growth", name: "GROWTH", monthlyPrice: 9900 });

        const { POST } = await import("./route");
        const response = await POST(jsonRequest({ planId: "growth", country: "IN", state: "Delhi" }) as any);

        expect(response.status).toBe(500);
        expect(mockCreateOrder).not.toHaveBeenCalled();
    });

    it("treats a lowercase country code as India", async () => {
        mockPrisma.plan.findUnique.mockResolvedValue({ id: "plan-growth", name: "GROWTH", monthlyPrice: 9900 });

        const { POST } = await import("./route");
        const response = await POST(jsonRequest({ planId: "growth", country: "in", state: "Delhi" }) as any);

        expect(response.status).toBe(200);
        expect(mockCreateOrder).toHaveBeenCalledWith(
            11682,
            expect.any(String),
            expect.any(String),
            expect.objectContaining({ country: "IN", state: "Delhi", taxType: "CGST_SGST" })
        );
    });

    it("refuses a non-India customer without creating an order, since plans are sold only in India", async () => {
        mockPrisma.plan.findUnique.mockResolvedValue({ id: "plan-pro", name: "PRO", monthlyPrice: 549900, yearlyPrice: 5189900 });

        const { POST } = await import("./route");
        for (const body of [{ planId: "pro", country: "US" }, { planId: "pro", country: "DE", interval: "year" }, { priceId: "price_pro_monthly", country: "GB" }]) {
            const response = await POST(jsonRequest(body) as any);
            expect(response.status).toBe(400);
        }
        expect(mockCreateOrder).not.toHaveBeenCalled();
    });

    it("charges the yearly INR price plus GST for a yearly order and records the interval in the order notes", async () => {
        mockPrisma.plan.findUnique.mockResolvedValue({ id: "plan-pro", name: "PRO", monthlyPrice: 559900, yearlyPrice: 5309900 });

        const { POST } = await import("./route");
        const response = await POST(jsonRequest({ planId: "pro", country: "IN", state: "Delhi", interval: "year" }) as any);

        expect(response.status).toBe(200);
        expect(mockCreateOrder).toHaveBeenCalledWith(
            6265682, // 5309900 + 18% GST
            expect.any(String),
            expect.any(String),
            expect.objectContaining({ interval: "year", taxableValue: 5309900, taxAmount: 955782 })
        );
    });

    it("keeps an order with no interval monthly", async () => {
        mockPrisma.plan.findUnique.mockResolvedValue({ id: "plan-pro", name: "PRO", monthlyPrice: 559900, yearlyPrice: 5309900 });

        const { POST } = await import("./route");
        await POST(jsonRequest({ planId: "pro", country: "IN", state: "Delhi" }) as any);

        expect(mockCreateOrder).toHaveBeenCalledWith(
            expect.any(Number), expect.any(String), expect.any(String),
            expect.objectContaining({ interval: "month", taxableValue: 559900 })
        );
    });

    it("400s a yearly order for a plan with no yearly price, and for a yearly order without a plan", async () => {
        mockPrisma.plan.findUnique.mockResolvedValue({ id: "plan-pro", name: "PRO", monthlyPrice: 559900, yearlyPrice: null });

        const { POST } = await import("./route");
        const noYearly = await POST(jsonRequest({ planId: "pro", country: "IN", state: "Delhi", interval: "year" }) as any);
        const noPlan = await POST(jsonRequest({ priceId: "price_pro_monthly", country: "IN", state: "Delhi", interval: "year" }) as any);

        expect(noYearly.status).toBe(400);
        expect(noPlan.status).toBe(400);
        expect(mockCreateOrder).not.toHaveBeenCalled();
    });

    it("persists the billing address on the team and clears state for non-India, even though it refuses the order", async () => {
        mockPrisma.plan.findUnique.mockResolvedValue({ id: "plan-pro", name: "PRO", monthlyPrice: 549900, yearlyPrice: 5189900 });

        const { POST } = await import("./route");
        await POST(jsonRequest({ planId: "starter", country: "US" }) as any);

        expect(mockPrisma.team.update).toHaveBeenCalledWith({
            where: { id: "team-1" },
            data: { billingCountry: "US", billingState: null },
        });
    });

    it("400s for an unknown plan alias", async () => {
        mockPrisma.plan.findUnique.mockResolvedValue(null);

        const { POST } = await import("./route");
        const response = await POST(jsonRequest({ planId: "nonexistent", country: "IN", state: "Delhi" }) as any);

        expect(response.status).toBe(400);
        expect(mockCreateOrder).not.toHaveBeenCalled();
    });

    // roadmap 3.3 (S-10): a non-string priceId used to throw on
    // `priceId.includes(...)` and come back as a 500.
    it("400s a non-string priceId instead of crashing", async () => {
        const { POST } = await import("./route");
        const response = await POST(jsonRequest({ priceId: 42, country: "US" }) as any);

        expect(response.status).toBe(400);
        expect((await response.json()).code).toBe("VALIDATION_ERROR");
        expect(mockPrisma.team.update).not.toHaveBeenCalled();
        expect(mockCreateOrder).not.toHaveBeenCalled();
    });

    describe("per-seat plans", () => {
        const growth = { id: "plan-growth", name: "GROWTH", monthlyPrice: 9900, yearlyPrice: 94800 };
        const enterprise = { id: "plan-ent", name: "ENTERPRISE", monthlyPrice: 14900, yearlyPrice: 142800 };

        it("charges Enterprise for its three-seat minimum even with the switch off", async () => {
            mockPrisma.plan.findUnique.mockResolvedValue(enterprise);
            const { POST } = await import("./route");
            const response = await POST(jsonRequest({ planId: "enterprise", country: "IN", state: "Delhi", seats: 9 }) as any);

            expect(response.status).toBe(200);
            expect(mockCreateOrder).toHaveBeenCalledWith(
                52746, // 3 x 14900 = 44700, + 18% GST
                expect.any(String), expect.any(String),
                expect.objectContaining({ seats: 3, taxableValue: 44700 })
            );
        });

        it("with the switch on, charges for the seats asked for, but never fewer than the team uses", async () => {
            seatState.perSeatOn = true;
            seatState.used = 4;
            mockPrisma.plan.findUnique.mockResolvedValue(growth);
            const { POST } = await import("./route");

            await POST(jsonRequest({ planId: "growth", country: "IN", state: "Delhi", seats: 2 }) as any);
            expect(mockCreateOrder).toHaveBeenLastCalledWith(expect.any(Number), expect.any(String), expect.any(String),
                expect.objectContaining({ seats: 4, taxableValue: 39600 }));

            await POST(jsonRequest({ planId: "growth", country: "IN", state: "Delhi", seats: 6 }) as any);
            expect(mockCreateOrder).toHaveBeenLastCalledWith(expect.any(Number), expect.any(String), expect.any(String),
                expect.objectContaining({ seats: 6, taxableValue: 59400 }));
        });

        it("opens a Dodo checkout for a customer outside India, for the team's seat count", async () => {
            seatState.perSeatOn = true;
            seatState.dodoConfigured = true;
            seatState.used = 2;
            mockPrisma.plan.findUnique.mockResolvedValue(growth);
            const { POST } = await import("./route");

            const response = await POST(jsonRequest({ planId: "growth", country: "US" }) as any);

            expect(response.status).toBe(200);
            expect(await response.json()).toEqual({ gateway: "DODO", url: "https://test.checkout.dodopayments.com/cks_1", seats: 2 });
            expect(mockDodo.checkoutSessions.create).toHaveBeenCalledWith(expect.objectContaining({
                product_cart: [{ product_id: "pdt_growth", quantity: 2 }],
                customer: { email: "owner@example.com", name: "Owner" },
                billing_address: { country: "US" },
                metadata: { teamId: "team-1", userId: "user-1", planId: "plan-growth" },
            }));
            expect(mockCreateOrder).not.toHaveBeenCalled();
        });

        it("changes an existing Dodo subscription in place instead of starting a second one", async () => {
            seatState.perSeatOn = true;
            seatState.dodoConfigured = true;
            seatState.subscription = { gateway: "DODO", externalSubscriptionId: "sub_1", status: "active", currentPeriodEnd: new Date(Date.now() + 86400000) };
            mockPrisma.plan.findUnique.mockResolvedValue(enterprise);
            const { POST } = await import("./route");

            const response = await POST(jsonRequest({ planId: "enterprise", country: "US" }) as any);

            expect(response.status).toBe(200);
            expect(mockDodo.subscriptions.changePlan).toHaveBeenCalledWith("sub_1", {
                product_id: "pdt_ent",
                quantity: 3,
                proration_billing_mode: "prorated_immediately",
                on_payment_failure: "prevent_change",
            });
            expect(mockDodo.checkoutSessions.create).not.toHaveBeenCalled();
        });

        it("refuses yearly billing through Dodo", async () => {
            seatState.perSeatOn = true;
            seatState.dodoConfigured = true;
            mockPrisma.plan.findUnique.mockResolvedValue(growth);
            const { POST } = await import("./route");

            const response = await POST(jsonRequest({ planId: "growth", country: "US", interval: "year" }) as any);

            expect(response.status).toBe(400);
            expect(mockDodo.checkoutSessions.create).not.toHaveBeenCalled();
        });

        it("does not offer Dodo while the switch is off, even with its keys set", async () => {
            seatState.dodoConfigured = true;
            mockPrisma.plan.findUnique.mockResolvedValue(growth);
            const { POST } = await import("./route");

            const response = await POST(jsonRequest({ planId: "growth", country: "US" }) as any);

            expect(response.status).toBe(400);
            expect(mockDodo.checkoutSessions.create).not.toHaveBeenCalled();
        });
    });
});
